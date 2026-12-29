#include "routing/select.hpp"

#include "routing/greedy.hpp"
#include "routing/placement.hpp"
#include "geometry/overlap.hpp"
#include "parts/pogo.hpp"
#include "base/stopwatch.hpp"

#include <algorithm>
#include <array>
#include <bit>
#include <cmath>
#include <cstdint>
#include <iterator>
#include <map>
#include <set>
#include <string>

namespace chitos {

namespace {

constexpr std::size_t pin_pads = 2;  // pads each pogo end is paired with, nearest first
constexpr double skip_cost = 1e4;    // mm-equivalent price of leaving a pin without a cable, beyond any routing
constexpr double unlimited = 1e30;
constexpr int quick_runs = 1;  // of the greedy router

// Pogo pair index per pogo end node of the board graph.
std::map<int, int> pogo_of_node(const board& b)
{
    std::map<int, int> out;
    for (std::size_t i = 0; i < b.pogos.size(); ++i) {
        out[b.pogo_pin_nodes[i]] = static_cast<int>(i);
        out[b.pogo_pad_nodes[i]] = static_cast<int>(i);
    }
    return out;
}

// The solder points of one face and the pairs of them worth a cable.
class face_ends {
public:
    face_ends(const board& b, const std::map<int, int>& pogo_at, int face) : b_{b}
    {
        for (int n = 0; n < static_cast<int>(b.terminals.size()); ++n) {
            if (pin_count(b, b.terminals[n]) < 2) continue;
            for (const int v : b.terminals[n].nodes) add(v, face, n, -1);
        }
        for (const auto& [v, q] : pogo_at)
            if (b.connector_blocker[b.pogos[q].connector] < 0) add(v, face, -1, b.pogos[q].connector);
    }

    const std::vector<solder_point>& points() const { return points_; }

    // The connector a point is a tail of, -1 for a pad.
    int connector(int i) const { return connector_[i]; }

    // Index pairs i < j, by net: every two pads of its net, each tail with its nearest pads, so every pin has a way in,
    // and each point with a tail per crossing net at every other joint, so that all of them can pass.
    std::set<std::pair<int, int>> pairs(int net) const
    {
        std::vector<int> pads;
        std::vector<int> tails;
        for (int i = 0; i < static_cast<int>(points_.size()); ++i) {
            if (net_[i] == net) pads.push_back(i);
            if (net_[i] < 0) tails.push_back(i);
        }
        std::set<std::pair<int, int>> out;
        const auto link = [&](int i, int j) { out.insert({std::min(i, j), std::max(i, j)}); };
        for (const int i : pads)
            for (const int j : pads)
                if (i < j && pin(i) != pin(j)) link(i, j);
        const auto link_to_joints = [&](int i, std::size_t count) {
            std::map<int, std::vector<int>> at_joint;
            for (const int j : tails)
                if (connector(i) < 0 || joint(i) != joint(j)) at_joint[joint(j)].push_back(j);
            for (const auto& [_, others] : at_joint)
                for (const int j : nearest(i, others, count)) link(i, j);
        };
        const int nets = std::clamp(crossing_nets(b_.parts), min_connector_pins, max_connector_pins);
        for (const auto* from : {&pads, &tails})
            for (const int i : *from) link_to_joints(i, static_cast<std::size_t>(nets));
        for (const int i : tails)
            for (const int j : nearest(i, pads, pin_pads)) link(i, j);
        return out;
    }

private:
    const board& b_;
    std::vector<solder_point> points_;
    std::vector<int> net_;  // -1 for pogo ends, usable by any net
    std::vector<int> connector_;

    void add(int v, int face, int net, int connector)
    {
        const node& n = b_.graph.nodes[v];
        if (n.face != face) return;
        points_.push_back({v, n.pos, n.side});
        net_.push_back(net);
        connector_.push_back(connector);
    }

    int pin(int i) const { return b_.graph.nodes[points_[i].node].resource; }
    int joint(int i) const { return b_.connectors[connector_[i]].seam; }

    std::vector<int> nearest(int i, std::vector<int> others, std::size_t count) const
    {
        std::sort(others.begin(), others.end(), [&](int x, int y) {
            return (points_[x].pos - points_[i].pos).norm() < (points_[y].pos - points_[i].pos).norm();
        });
        if (others.size() > count) others.resize(count);
        return others;
    }
};

// Adds the clashes among some cables of one tile, in ascending order. Many share pieces and holes, so it compares each
// of those once.
void add_clashes_of(const std::vector<int>& cables, const std::vector<offered_cable>& offered, const params& p, clash_table& out)
{
    struct shape {
        vec2 a;
        vec2 b;
        layer_side side;  // none for a hole at a
        shape_set users;
        shape_set rivals;
    };
    const shape_set none{cables.size()};
    std::vector<shape> shapes;
    std::map<std::array<double, 5>, int> known;
    std::vector<std::vector<int>> shapes_of(cables.size());
    for (std::size_t k = 0; k < cables.size(); ++k) {
        const auto add = [&](const vec2& a, const vec2& b, layer_side side) {
            const auto [at, fresh] = known.try_emplace({a.x(), a.y(), b.x(), b.y(), static_cast<double>(side)}, static_cast<int>(shapes.size()));
            if (fresh) shapes.push_back({a, b, side, none, none});
            shapes[at->second].users.add(k);
            shapes_of[k].push_back(at->second);
        };
        const cable_candidate& c = offered[cables[k]].cable;
        for (const vec2& h : c.holes) add(h, h, layer_side::none);
        for (const cable_segment& s : c.segments) add(s.a, s.b, s.side);
    }
    for (std::size_t i = 0; i < shapes.size(); ++i)
        for (std::size_t j = 0; j <= i; ++j) {
            shape& x = shapes[i];
            shape& y = shapes[j];
            if (x.side != y.side) continue;
            if (x.side == layer_side::none ? (x.a - y.a).norm() >= p.wire_pitch() : !cables_clash(x.a, x.b, y.a, y.b, p.cableDiameter)) continue;
            x.rivals.add(y.users);
            y.rivals.add(x.users);
        }
    for (std::size_t k = 0; k < cables.size(); ++k) {
        shape_set rivals = none;
        for (const int s : shapes_of[k]) rivals.add(shapes[s].rivals);
        for (std::size_t other = 0; other < cables.size(); ++other)
            if (other != k && rivals.has(other)) out.cables[cables[k]].push_back(cables[other]);
    }
}

using row = std::vector<std::pair<int, double>>;

// The MILP over the offered cables and the board's connectors.
class selection_model {
public:
    selection_model(const board& b, const std::vector<offered_cable>& offered, const clash_table& clashes, const select_options& o)
        : b_{b}, offered_{offered}, clashes_{clashes}, options_{o}, pogo_at_{pogo_of_node(b)}
    {
        add_cables();
        add_connectors();
        add_tile_tree();
        for (int n = 0; n < static_cast<int>(b_.terminals.size()); ++n) add_net(n);
        add_clashes();
    }

    const milp_model& model() const { return m_; }

    std::vector<std::pair<int, double>> values_of(const selection& s) const
    {
        std::map<int, double> out;
        for (const int v : x_) out[v] = 0;
        for (const int v : y_) out[v] = 0;
        for (const std::vector<int>& of_net : z_)
            for (const int v : of_net) out[v] = 0;
        for (const auto& [pin, v] : skips_) out[v] = std::find(s.skipped.begin(), s.skipped.end(), pin) != s.skipped.end() ? 1 : 0;
        for (const int i : s.picks) out[x_[i]] = 1;
        for (const auto& [q, n] : s.pogo_use) out[z_[q][n]] = out[y_[b_.pogos[q].connector]] = 1;
        return {out.begin(), out.end()};
    }

    selection read(const milp_result& r) const
    {
        selection s;
        s.status = r.status;
        if (r.status != milp_status::optimal && r.status != milp_status::feasible) return s;
        s.objective = r.objective;
        s.gap = r.gap;
        const auto on = [&](int v) { return r.values[v] > 0.5; };
        for (std::size_t i = 0; i < offered_.size(); ++i)
            if (on(x_[i])) {
                s.picks.push_back(static_cast<int>(i));
                s.cables.push_back(offered_[i].cable);
                s.cable_net.push_back(offered_[i].net);
            }
        for (std::size_t c = 0; c < b_.connectors.size(); ++c)
            if (on(y_[c])) s.connectors.push_back(static_cast<int>(c));
        for (std::size_t q = 0; q < b_.pogos.size(); ++q)
            for (std::size_t n = 0; n < b_.terminals.size(); ++n)
                if (on(z_[q][n])) s.pogo_use.push_back({static_cast<int>(q), static_cast<int>(n)});
        for (const auto& [pin, var] : skips_)
            if (on(var)) s.skipped.push_back(pin);
        s.objective -= skip_cost * static_cast<double>(s.skipped.size());
        return s;
    }

private:
    const board& b_;
    const std::vector<offered_cable>& offered_;
    const clash_table& clashes_;
    const select_options& options_;
    std::map<int, int> pogo_at_;
    milp_model m_;
    std::vector<int> x_;               // per offered cable
    std::vector<int> ends_;            // per offered cable, the same for cables of one net between the same two pins
    std::vector<int> y_;               // per connector
    std::map<int, std::vector<int>> at_joint_;  // joint -> its connectors
    std::vector<std::vector<int>> z_;  // per pogo pair and net
    std::vector<std::pair<net_pin, int>> skips_;

    int metal(int v) const { return b_.graph.nodes[v].resource; }

    void add_cables()
    {
        std::map<std::array<int, 3>, int> seen;
        for (const offered_cable& o : offered_) {
            x_.push_back(m_.add_var(cable_cost(o.cable, b_.params), 0, 1, true));
            const auto [a, b] = std::minmax({metal(o.cable.from), metal(o.cable.to)});
            ends_.push_back(seen.insert({{o.net, a, b}, static_cast<int>(seen.size())}).first->second);
        }
    }

    void add_connectors()
    {
        for (std::size_t c = 0; c < b_.connectors.size(); ++c) {
            y_.push_back(m_.add_var(b_.params.wConnector, 0, b_.connector_blocker[c] < 0 ? 1 : 0, true));
            at_joint_[b_.connectors[c].seam].push_back(static_cast<int>(c));
        }
        for (const pogo_pair& q : b_.pogos) {
            row r;
            z_.emplace_back();
            for (std::size_t n = 0; n < b_.terminals.size(); ++n) {
                z_.back().push_back(m_.add_var(b_.params.wPogo, 0, 1, true));
                r.push_back({z_.back()[n], 1});
            }
            r.push_back({y_[q.connector], -1});
            m_.add_row(r, -unlimited, 0);
        }
        // a net crosses each joint once at most
        for (std::size_t c = 0; c < b_.connectors.size(); ++c)
            for (std::size_t n = 0; n < b_.terminals.size(); ++n) {
                row r{{y_[c], -1}};
                for (const int q : b_.connectors[c].pairs) r.push_back({z_[q][n], 1});
                m_.add_row(std::move(r), -unlimited, 0);
            }
    }

    // The two tiles of a joint.
    std::pair<int, int> tiles_at(int joint) const
    {
        const pogo_connector& c = b_.connectors[at_joint_.at(joint).front()];
        return {c.pin_face, c.pad_face};
    }

    // The joints in use form trees: each tile has one parent at most and lies a level below it.
    void add_tile_tree()
    {
        const double tiles = static_cast<double>(b_.net.faces.size());
        std::vector<int> level;
        for (std::size_t t = 0; t < b_.net.faces.size(); ++t) level.push_back(m_.add_var(0, 0, tiles - 1, false));
        std::map<int, row> parents;
        for (const auto& [joint, connectors] : at_joint_) {
            row used;
            for (const int c : connectors) used.push_back({y_[c], -1});
            const auto [a, b] = tiles_at(joint);
            for (const auto& [parent, child] : {std::pair{a, b}, std::pair{b, a}}) {
                const int below = m_.add_var(0, 0, 1, true);
                used.push_back({below, 1});
                parents[child].push_back({below, 1});
                m_.add_row({{level[child], 1}, {level[parent], -1}, {below, -tiles}}, 1 - tiles, unlimited);
            }
            m_.add_row(std::move(used), 0, 0);
        }
        for (auto& [tile, r] : parents) m_.add_row(std::move(r), -unlimited, 1);
    }

    // The net's pins less the lost ones, its source first.
    std::vector<int> pins_of(int n) const
    {
        std::vector<int> pins;
        for (const int v : b_.terminals[n].nodes) {
            const int pin = metal(v);
            const bool lost = std::find(options_.lost.begin(), options_.lost.end(), net_pin{n, pin}) != options_.lost.end();
            if (!lost && std::find(pins.begin(), pins.end(), pin) == pins.end()) pins.push_back(pin);
        }
        return pins;
    }

    void add_net(int n)
    {
        const std::vector<int> pins = pins_of(n);
        if (pins.size() < 2) {
            for (std::size_t i = 0; i < offered_.size(); ++i)
                if (offered_[i].net == n) m_.upper[x_[i]] = 0;
            for (const std::vector<int>& of_net : z_) m_.upper[of_net[n]] = 0;
            return;
        }
        std::map<int, int> skip;  // pin -> variable, 1 when it is left out
        for (std::size_t i = 1; i < pins.size(); ++i) {
            skip[pins[i]] = m_.add_var(skip_cost, 0, 1, true);
            skips_.push_back({{n, pins[i]}, skip[pins[i]]});
        }
        add_flow(n, pins, skip);
        add_degrees(n, pins, skip);
        add_tile_trees(n, pins, skip);
    }

    // One unit of flow from the first pin to each other pin, through chosen cables and contacts only.
    void add_flow(int n, const std::vector<int>& pins, const std::map<int, int>& skip)
    {
        const double cap = static_cast<double>(pins.size()) - 1;
        std::map<int, row> balance;  // pin or pogo end -> flow terms (out +, in -)
        const auto link = [&](int u, int v, const std::vector<int>& ways) {
            for (const auto& [from, to] : {std::pair{u, v}, std::pair{v, u}}) {
                const int f = m_.add_var(0, 0, cap, false);
                row open{{f, 1}};
                for (const int way : ways) open.push_back({way, -cap});
                m_.add_row(std::move(open), -unlimited, 0);
                balance[from].push_back({f, 1});
                balance[to].push_back({f, -1});
            }
        };
        std::map<int, std::vector<int>> between;  // the cables two ends have to choose from
        for (std::size_t i = 0; i < offered_.size(); ++i)
            if (offered_[i].net == n) between[ends_[i]].push_back(static_cast<int>(i));
        for (const auto& [ends, cables] : between) {
            row one;
            std::vector<int> ways;
            for (const int i : cables) {
                one.push_back({x_[i], 1});
                ways.push_back(x_[i]);
            }
            if (cables.size() > 1) m_.add_row(std::move(one), -unlimited, 1);
            const cable_candidate& c = offered_[cables.front()].cable;
            link(metal(c.from), metal(c.to), ways);
        }
        for (std::size_t q = 0; q < b_.pogos.size(); ++q)
            link(metal(b_.pogo_pin_nodes[q]), metal(b_.pogo_pad_nodes[q]), {z_[q][n]});
        for (const int pin : pins) balance[pin];
        for (auto& [v, r] : balance) {
            double rhs = 0;
            if (v == pins.front()) {
                rhs = cap;
                for (const auto& [pin, var] : skip) r.push_back({var, 1});
            } else if (std::find(pins.begin(), pins.end(), v) != pins.end()) {
                rhs = -1;
                if (skip.count(v)) r.push_back({skip.at(v), -1});
            }
            m_.add_row(r, rhs, rhs);
        }
    }

    // No more cables at a pad than fit, one at each end of a contact in use, and one or more at every pin.
    void add_degrees(int n, const std::vector<int>& pins, const std::map<int, int>& skip)
    {
        std::map<int, row> degree;  // cables meeting at each pad or pogo end
        for (std::size_t i = 0; i < offered_.size(); ++i)
            if (offered_[i].net == n)
                for (const int v : {offered_[i].cable.from, offered_[i].cable.to}) degree[v].push_back({x_[i], 1});
        std::map<int, row> pin_degree;
        for (const int pin : pins) pin_degree[pin];
        for (auto& [v, r] : degree) {
            const node& nd = b_.graph.nodes[v];
            if (nd.kind == node_kind::pad) {
                m_.add_row(r, 0, nd.cable_limit);
                row& all = pin_degree[nd.resource];
                all.insert(all.end(), r.begin(), r.end());
            } else {
                r.push_back({z_[pogo_at_.at(v)][n], -1});
                m_.add_row(r, 0, 0);
            }
        }
        for (std::size_t q = 0; q < b_.pogos.size(); ++q)
            for (const int v : {b_.pogo_pin_nodes[q], b_.pogo_pad_nodes[q]})
                if (!degree.count(v)) m_.upper[z_[q][n]] = 0;
        for (auto& [pin, r] : pin_degree) {
            if (std::find(pins.begin(), pins.end(), pin) == pins.end()) continue;
            // the first pin needs none only once every other is left out
            for (const auto& [other, var] : skip)
                if (pin == pins.front()) r.push_back({var, 1.0 / static_cast<double>(skip.size())});
                else if (other == pin) r.push_back({var, 1});
            m_.add_row(r, 1, unlimited);
        }
    }

    // On each tile a net is a tree of its own that joins its pins and contacts there, one cable less than those. All
    // implied by the flow and the tile tree, but these rows bring the bound close to the best routing.
    void add_tile_trees(int n, const std::vector<int>& pins, const std::map<int, int>& skip)
    {
        std::map<int, std::vector<int>> on_tile;  // the net's pins
        for (const int v : b_.terminals[n].nodes) {
            std::vector<int>& here = on_tile[b_.graph.nodes[v].face];
            const bool kept = std::find(pins.begin(), pins.end(), metal(v)) != pins.end();
            if (kept && std::find(here.begin(), here.end(), metal(v)) == here.end()) here.push_back(metal(v));
        }
        row all;  // one contact less than tiles
        for (std::size_t q = 0; q < b_.pogos.size(); ++q) all.push_back({z_[q][n], 1});
        for (const face& f : b_.net.faces) {
            const std::vector<int>& here = on_tile[f.id];
            const bool source = !here.empty() && here.front() == pins.front();
            const int reached = m_.add_var(0, source ? 1 : 0, 1, false);
            all.push_back({reached, -1});
            row cables{{reached, 1}};
            row contacts{{reached, -1}};
            for (std::size_t i = 0; i < offered_.size(); ++i)
                if (offered_[i].net == n && offered_[i].cable.face == f.id) cables.push_back({x_[i], 1});
            for (const auto& [joint, connectors] : at_joint_) {
                const auto [a, b] = tiles_at(joint);
                if (a != f.id && b != f.id) continue;
                row through{{reached, -1}};
                for (const int c : connectors)
                    for (const int q : b_.connectors[c].pairs) {
                        cables.push_back({z_[q][n], -1});
                        contacts.push_back({z_[q][n], 1});
                        through.push_back({z_[q][n], 1});
                    }
                m_.add_row(std::move(through), -unlimited, 0);
            }
            if (!source) m_.add_row(std::move(contacts), 0, unlimited);
            for (const int pin : here) {
                const auto it = skip.find(pin);
                if (it == skip.end()) continue;
                cables.push_back({it->second, 1});
                m_.add_row({{reached, 1}, {it->second, 1}}, 1, unlimited);
            }
            m_.add_row(std::move(cables), static_cast<double>(here.size()), static_cast<double>(here.size()));
        }
        m_.add_row(std::move(all), -1, -1);
    }

    // One row per clique of cables and housings that exclude each other.
    void add_clashes()
    {
        const int cables = static_cast<int>(offered_.size());
        std::vector<std::pair<int, int>> pairs;
        for (int i = 0; i < cables; ++i) {
            for (const int j : clashes_.cables[i])
                if (i < j) pairs.push_back({i, j});
            for (const int c : clashes_.connectors[i]) pairs.push_back({i, cables + c});
        }
        for (int c = 0; c < static_cast<int>(y_.size()); ++c)
            for (const int d : clashes_.rivals[c])
                if (c < d) pairs.push_back({cables + c, cables + d});
        std::vector<int> vars = x_;
        vars.insert(vars.end(), y_.begin(), y_.end());
        for (const std::vector<int>& clique : clique_cover(static_cast<int>(vars.size()), pairs)) {
            row r;
            for (const int i : clique) r.push_back({vars[i], 1});
            m_.add_row(std::move(r), -unlimited, 1);
        }
    }
};

}  // namespace

bool fouls_housing(const board& b, const cable_candidate& x, const pogo_connector& c)
{
    const params& p = b.params;
    if (c.pin_face != x.face && c.pad_face != x.face) return false;
    for (const vec2& h : x.holes)
        if (pogo_covers(c, x.face, h, p.hole_diameter() / 2, p)) return true;
    for (const cable_segment& s : x.segments)
        if (s.side == layer_side::bottom && runs_into_housing(c, x.face, s.a, s.b, p)) return true;
    for (const int q : c.pairs)
        for (const int v : {b.pogo_pin_nodes[q], b.pogo_pad_nodes[q]}) {
            const node& tail = b.graph.nodes[v];
            if (tail.face == x.face && std::any_of(x.holes.begin(), x.holes.end(), [&](const vec2& h) { return crowds_tail(h, tail.pos, p); }))
                return true;
            if (v == x.from || v == x.to || tail.face != x.face) continue;
            for (const cable_segment& s : x.segments)
                if (segment_distance(tail.pos, s.a, s.b) < p.cableDiameter / 2) return true;
        }
    return false;
}

std::vector<solder_point> solder_points(const board& b, int face) { return face_ends{b, pogo_of_node(b), face}.points(); }

std::vector<vec2> slots_on(const board& b, const face_sides& space, const std::vector<solder_point>& points)
{
    std::vector<vec2> slots = hole_slots(space, points, b.params);
    for (const vec2& s : pin_approach_slots(space, b, b.params)) slots.push_back(s);
    return slots;
}

clash_table find_clashes(const board& b, const std::vector<offered_cable>& offered)
{
    clash_table out;
    out.cables.resize(offered.size());
    out.connectors.resize(offered.size());
    out.blocked.resize(b.connectors.size());
    out.rivals.resize(b.connectors.size());
    for (std::size_t c = 0; c < b.connectors.size(); ++c)
        for (std::size_t d = 0; d < b.connectors.size(); ++d)
            if (c != d && pogo_clash(b.connectors[c], b.connectors[d], b.params)) out.rivals[c].push_back(static_cast<int>(d));
    std::vector<std::vector<int>> on_tile(b.net.faces.size());
    for (int i = 0; i < static_cast<int>(offered.size()); ++i) on_tile[offered[i].cable.face].push_back(i);
    for (const std::vector<int>& cables : on_tile) add_clashes_of(cables, offered, b.params, out);
    for (int i = 0; i < static_cast<int>(offered.size()); ++i) {
        for (int c = 0; c < static_cast<int>(b.connectors.size()); ++c) {
            if (b.connector_blocker[c] >= 0 || !fouls_housing(b, offered[i].cable, b.connectors[c])) continue;
            out.connectors[i].push_back(c);
            out.blocked[c].push_back(i);
        }
    }
    return out;
}

std::vector<offered_cable> offer_cables(const board& b, const std::vector<cable_candidate>& chosen)
{
    const params& p = b.params;
    const std::map<int, int> pogo_at = pogo_of_node(b);
    std::vector<offered_cable> out;
    for (const face& f : b.net.faces) {
        const face_ends ends{b, pogo_at, f.id};
        const std::vector<solder_point>& points = ends.points();
        const face_sides fs = face_free_space(b, f.id);
        const std::vector<vec2> slots = slots_on(b, fs, points);
        // a second graph whose underside skips every housing, so some cables survive whichever are chosen
        std::array<cable_graph, 2> graphs{build_cable_graph(fs, slots, points, p),
                                          build_cable_graph(clear_of_housings(b, fs), slots, points, p)};
        std::vector<cable_candidate> here;
        std::copy_if(chosen.begin(), chosen.end(), std::back_inserter(here), [&](const cable_candidate& c) { return c.face == f.id; });
        if (!here.empty())
            for (cable_graph& g : graphs) keep_off(g, here, p);
        const auto fouls = [&](const cable_candidate& c, int connector) {
            return connector >= 0 && fouls_housing(b, c, b.connectors[connector]);
        };
        const auto clears_all = [&](const cable_candidate& c) {
            for (int k = 0; k < static_cast<int>(b.connectors.size()); ++k)
                if (b.connector_blocker[k] < 0 && fouls(c, k)) return false;
            return true;
        };
        const auto cables_between = [&](int i, int j) {
            std::vector<cable_candidate> found;
            for (std::size_t k = 0; k < graphs.size() && std::none_of(found.begin(), found.end(), clears_all); ++k) {
                for (cable_candidate& c : cable_candidates(graphs[k], f.id, i, j, p)) {
                    // a cable soldered to a housing's tail cannot run into that housing
                    if (fouls(c, ends.connector(i)) || fouls(c, ends.connector(j))) continue;
                    if (std::none_of(found.begin(), found.end(), [&](const cable_candidate& d) { return d.holes == c.holes; }))
                        found.push_back(std::move(c));
                }
            }
            return found;
        };
        std::map<std::pair<int, int>, std::vector<cable_candidate>> known;  // tails are paired alike for every net
        for (int n = 0; n < static_cast<int>(b.terminals.size()); ++n)
            for (const auto& ij : ends.pairs(n)) {
                const auto [at, fresh] = known.try_emplace(ij);
                if (fresh) at->second = cables_between(ij.first, ij.second);
                for (const cable_candidate& c : at->second) out.push_back({c, n});
            }
    }
    return out;
}

selection complete_selection(const board& b, const std::vector<offered_cable>& offered, const std::vector<int>& picks,
                             const std::vector<std::pair<int, int>>& pogo_use, double cost)
{
    selection s;
    s.picks = picks;
    for (const int i : picks) {
        s.cables.push_back(offered[i].cable);
        s.cable_net.push_back(offered[i].net);
    }
    std::set<int> used;
    for (const auto& [q, n] : pogo_use) used.insert(b.pogos[q].connector);
    s.connectors.assign(used.begin(), used.end());
    s.pogo_use = pogo_use;
    s.status = milp_status::feasible;
    s.objective = cost;
    return s;
}

bool found(const selection& s) { return s.status == milp_status::optimal || s.status == milp_status::feasible; }

selection select_quickly(const board& b, const std::vector<offered_cable>& offered, const clash_table& clashes, const select_options& o)
{
    const greedy_routing r = route_greedily(b, offered, clashes, o.lost, quick_runs, {o.start.picks, o.start.pogo_use, {}, 0});
    selection s = complete_selection(b, offered, r.cables, r.pogo_use, r.cost);
    s.skipped = r.skipped;
    return s;
}

selection select_cables(const board& b, const std::vector<offered_cable>& offered, const clash_table& clashes, const select_options& o)
{
    const stopwatch clock;
    const selection_model model{b, offered, clashes, o};
    milp_options mo;
    mo.time_limit = o.time_limit - clock.seconds();
    mo.rel_gap = b.params.milpGap;
    mo.nearby = o.nearby;
    mo.stop = o.stop;
    if (found(o.start)) mo.start = model.values_of(o.start);
    if (o.on_better) mo.on_better = [&](const milp_result& r) { o.on_better(model.read(r)); };
    return model.read(solve_milp(model.model(), mo));
}

std::vector<net_route> apply_selection(board& b, const selection& s)
{
    routing_graph& g = b.graph;  // its edges so far are the contacts, in pair order
    std::vector<net_route> routes(b.terminals.size());
    for (std::size_t n = 0; n < b.terminals.size(); ++n) routes[n].net = b.terminals[n].net;
    const auto add_hole = [&](int face, const vec2& pos) {
        const int id = static_cast<int>(b.holes.size());
        const int metal = g.resource_count++;
        const auto add_side = [&](layer_side side, const char* where) {
            node n;
            n.face = face;
            n.side = side;
            n.pos = pos;
            n.folded = b.net.faces[face].to_folded(pos);
            n.resource = metal;
            n.source_id = id;
            n.label = "hole " + std::to_string(id) + where;
            g.nodes.push_back(std::move(n));
            return static_cast<int>(g.nodes.size()) - 1;
        };
        const int top = add_side(layer_side::top, " (top)");
        b.holes.push_back({face, pos, top, add_side(layer_side::bottom, " (underside)")});
        return b.holes.back();
    };
    const auto add_edge = [&](int net, const edge& e) {
        routes[net].edges.push_back(static_cast<int>(g.edges.size()));
        g.edges.push_back(e);
    };
    for (std::size_t k = 0; k < s.cables.size(); ++k) {
        const cable_candidate& c = s.cables[k];
        int at = c.from;
        for (std::size_t i = 0; i < c.segments.size(); ++i) {
            const cable_segment& seg = c.segments[i];
            const bool last = i + 1 == c.segments.size();
            int next = c.to;
            int after = -1;
            if (!last) {
                const hole_site h = add_hole(c.face, seg.b);
                next = seg.side == layer_side::top ? h.top_node : h.bottom_node;
                after = seg.side == layer_side::top ? h.bottom_node : h.top_node;
            }
            const edge_kind kind = i == 0 || last ? edge_kind::pad : edge_kind::run;
            add_edge(s.cable_net[k], {at, next, kind, seg.side, (seg.b - seg.a).norm()});
            if (!last) add_edge(s.cable_net[k], {next, after, edge_kind::through, layer_side::none, 0});
            at = after;
        }
    }
    for (const cable_candidate& c : s.cables)
        for (const int v : {c.from, c.to}) {
            node& end = g.nodes[v];
            if (!end.drilled || end.source_id >= 0) continue;
            end.source_id = static_cast<int>(b.holes.size());
            end.label += " in hole " + std::to_string(end.source_id);
            b.holes.push_back({end.face, end.pos, v, v});
        }
    for (const auto& [q, n] : s.pogo_use) routes[n].edges.push_back(q);
    return routes;
}

}  // namespace chitos
