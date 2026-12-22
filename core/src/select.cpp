#include "chitos/select.hpp"

#include "chitos/overlap.hpp"
#include "chitos/placement.hpp"
#include "chitos/pogo.hpp"

#include <algorithm>
#include <array>
#include <cmath>
#include <map>
#include <set>
#include <string>

namespace chitos {

namespace {

constexpr std::size_t pin_pads = 2;  // pads each pogo end is paired with, nearest first
constexpr double skip_cost = 1e4;    // mm-equivalent cost of leaving a pin without a cable
constexpr double unlimited = 1e30;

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

bool holes_clash(const cable_candidate& x, const cable_candidate& y, double min_gap)
{
    for (const vec2& h : x.holes)
        for (const vec2& k : y.holes)
            if ((h - k).norm() < min_gap) return true;
    return false;
}

bool strips_clash(const cable_candidate& x, const cable_candidate& y, double cable)
{
    for (const cable_segment& s : x.segments)
        for (const cable_segment& t : y.segments)
            if (s.side == t.side && same_strip(s.a, s.b, t.a, t.b, cable)) return true;
    return false;
}

int crossings(const cable_candidate& x, const cable_candidate& y)
{
    int n = 0;
    for (const cable_segment& s : x.segments)
        for (const cable_segment& t : y.segments)
            if (s.side == t.side && segments_cross(s.a, s.b, t.a, t.b)) ++n;
    return n;
}

// Whether a cable gets in the way of housing c: a hole or an underside piece in it, or a piece over one of its tails
// that the cable does not end at.
bool fouls_housing(const board& b, const cable_candidate& x, const pogo_connector& c, const params& p)
{
    if (c.pin_face != x.face && c.pad_face != x.face) return false;
    for (const vec2& h : x.holes)
        if (pogo_covers(c, x.face, h, p.hole_diameter() / 2, p)) return true;
    for (const cable_segment& s : x.segments)
        if (s.side == layer_side::bottom && runs_into_housing(c, x.face, s.a, s.b, p)) return true;
    for (const int q : c.pairs)
        for (const int v : {b.pogo_pin_nodes[q], b.pogo_pad_nodes[q]}) {
            const node& tail = b.graph.nodes[v];
            if (v == x.from || v == x.to || tail.face != x.face) continue;
            for (const cable_segment& s : x.segments)
                if (segment_distance(tail.pos, s.a, s.b) < p.cableDiameter / 2) return true;
        }
    return false;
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

    // Index pairs i < j, by net: every two pads of its net, each point with its nearest pogo ends on other joints, and
    // each pogo end with its nearest pads, so every pin has a way in.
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
        for (const auto* from : {&pads, &tails})
            for (const int i : *from) {
                std::vector<int> others;
                for (const int j : tails)
                    if (j != i && (connector(i) < 0 || joint(i) != joint(j))) others.push_back(j);
                for (const int j : nearest(i, others, static_cast<std::size_t>(b_.params.cableNeighbours))) link(i, j);
            }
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

}  // namespace

std::vector<offered_cable> offer_cables(const board& b)
{
    const params& p = b.params;
    const std::map<int, int> pogo_at = pogo_of_node(b);
    std::vector<offered_cable> out;
    for (const face& f : b.net.faces) {
        const face_ends ends{b, pogo_at, f.id};
        const std::vector<solder_point>& points = ends.points();
        const face_sides fs = face_free_space(b, f.id);
        std::vector<vec2> slots = hole_slots(fs, points, p);
        for (const vec2& s : pin_approach_slots(fs, b, p)) slots.push_back(s);
        // a second graph whose underside skips every housing, so some cables survive whichever are chosen
        const std::array<cable_graph, 2> graphs{build_cable_graph(fs, slots, points, p),
                                                build_cable_graph(clear_of_housings(b, fs), slots, points, p)};
        const auto fouls = [&](const cable_candidate& c, int connector) {
            return connector >= 0 && fouls_housing(b, c, b.connectors[connector], p);
        };
        const auto clears_all = [&](const cable_candidate& c) {
            for (int k = 0; k < static_cast<int>(b.connectors.size()); ++k)
                if (b.connector_blocker[k] < 0 && fouls(c, k)) return false;
            return true;
        };
        for (int n = 0; n < static_cast<int>(b.terminals.size()); ++n)
            for (const auto& [i, j] : ends.pairs(n)) {
                std::vector<cable_candidate> found;
                const auto take = [&](const cable_graph& g) {
                    for (cable_candidate& c : cable_candidates(g, f.id, i, j, p)) {
                        // a cable soldered to a housing's tail cannot run into that housing
                        if (fouls(c, ends.connector(i)) || fouls(c, ends.connector(j))) continue;
                        if (std::none_of(found.begin(), found.end(), [&](const cable_candidate& d) { return d.holes == c.holes; }))
                            found.push_back(std::move(c));
                    }
                };
                take(graphs[0]);
                if (std::none_of(found.begin(), found.end(), clears_all)) take(graphs[1]);
                for (cable_candidate& c : found) out.push_back({std::move(c), n});
            }
    }
    return out;
}

selection select_cables(const board& b, const std::vector<offered_cable>& offered, const select_options& o)
{
    const params& p = b.params;
    const int nets = static_cast<int>(b.terminals.size());
    const std::map<int, int> pogo_at = pogo_of_node(b);
    using row = std::vector<std::pair<int, double>>;
    milp_model m;
    std::vector<int> x(offered.size());
    for (std::size_t i = 0; i < offered.size(); ++i) {
        const cable_candidate& c = offered[i].cable;
        x[i] = m.add_var(p.wLen * c.length + p.wHole * static_cast<double>(c.holes.size()), 0, 1, true);
    }
    std::vector<int> y(b.connectors.size());
    std::map<int, row> per_joint;
    for (std::size_t c = 0; c < b.connectors.size(); ++c) {
        y[c] = m.add_var(p.wConnector, 0, b.connector_blocker[c] < 0 ? 1 : 0, true);
        per_joint[b.connectors[c].seam].push_back({y[c], 1});
    }
    for (const auto& [joint, terms] : per_joint) m.add_row(terms, -unlimited, 1);  // one housing per joint
    std::vector<std::vector<int>> z(b.pogos.size(), std::vector<int>(nets));
    for (std::size_t q = 0; q < b.pogos.size(); ++q) {
        row r;
        for (int n = 0; n < nets; ++n) {
            z[q][n] = m.add_var(p.wPogo, 0, 1, true);
            r.push_back({z[q][n], 1});
        }
        r.push_back({y[b.pogos[q].connector], -1});
        m.add_row(r, -unlimited, 0);
    }

    std::vector<std::pair<net_pin, int>> skips;  // pin, variable
    for (int n = 0; n < nets; ++n) {
        std::vector<int> pins;
        for (const int v : b.terminals[n].nodes) {
            const int pin = b.graph.nodes[v].resource;
            const bool lost = std::find(o.lost.begin(), o.lost.end(), net_pin{n, pin}) != o.lost.end();
            if (!lost && std::find(pins.begin(), pins.end(), pin) == pins.end()) pins.push_back(pin);
        }
        if (pins.size() < 2) {
            for (std::size_t i = 0; i < offered.size(); ++i)
                if (offered[i].net == n) m.upper[x[i]] = 0;
            for (std::size_t q = 0; q < b.pogos.size(); ++q) m.upper[z[q][n]] = 0;
            continue;
        }
        const double cap = static_cast<double>(pins.size()) - 1;
        std::map<int, int> skip;  // pin -> variable, 1 when it is left out
        if (o.may_skip)
            for (std::size_t i = 1; i < pins.size(); ++i) {
                skip[pins[i]] = m.add_var(skip_cost, 0, 1, true);
                skips.push_back({{n, pins[i]}, skip[pins[i]]});
            }

        std::map<int, row> balance;  // pin or pogo end -> flow terms (out +, in -)
        const auto at = [&](int v) { return b.graph.nodes[v].resource; };
        const auto add_flow = [&](int u, int v, int gate) {
            for (const auto& [from, to] : {std::pair{at(u), at(v)}, std::pair{at(v), at(u)}}) {
                const int f = m.add_var(0, 0, cap, false);
                m.add_row({{f, 1}, {gate, -cap}}, -unlimited, 0);
                balance[from].push_back({f, 1});
                balance[to].push_back({f, -1});
            }
        };
        for (std::size_t i = 0; i < offered.size(); ++i)
            if (offered[i].net == n) add_flow(offered[i].cable.from, offered[i].cable.to, x[i]);
        for (std::size_t q = 0; q < b.pogos.size(); ++q) add_flow(b.pogo_pin_nodes[q], b.pogo_pad_nodes[q], z[q][n]);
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
            m.add_row(r, rhs, rhs);
        }

        std::map<int, row> degree;  // cables meeting at each pad or pogo end
        for (std::size_t i = 0; i < offered.size(); ++i)
            if (offered[i].net == n)
                for (const int v : {offered[i].cable.from, offered[i].cable.to}) degree[v].push_back({x[i], 1});
        std::map<int, row> pin_degree;
        for (const int pin : pins) pin_degree[pin];
        for (auto& [v, r] : degree) {
            const node& nd = b.graph.nodes[v];
            if (nd.kind == node_kind::pad) {
                m.add_row(r, 0, nd.cable_limit);
                row& all = pin_degree[nd.resource];
                all.insert(all.end(), r.begin(), r.end());
            } else {
                // one cable soldered at each end of a contact in use
                r.push_back({z[pogo_at.at(v)][n], -1});
                m.add_row(r, 0, 0);
            }
        }
        for (std::size_t q = 0; q < b.pogos.size(); ++q)
            for (const int v : {b.pogo_pin_nodes[q], b.pogo_pad_nodes[q]})
                if (!degree.count(v)) m.upper[z[q][n]] = 0;
        for (auto& [pin, r] : pin_degree) {
            if (std::find(pins.begin(), pins.end(), pin) == pins.end()) continue;
            if (skip.count(pin)) r.push_back({skip.at(pin), 1});
            m.add_row(r, 1, unlimited);
        }

        // a tree: edges = nodes - 1, each contact adding two nodes and one edge
        row tree;
        for (std::size_t i = 0; i < offered.size(); ++i)
            if (offered[i].net == n) tree.push_back({x[i], 1});
        for (std::size_t q = 0; q < b.pogos.size(); ++q) tree.push_back({z[q][n], -1});
        for (const auto& [pin, var] : skip) tree.push_back({var, 1});
        m.add_row(tree, cap, cap);
    }

    // pairwise rules: clashes forbid a pair, crossings price it
    std::vector<std::pair<int, int>> clashes;           // cable pairs never chosen together
    std::vector<std::pair<int, int>> housing_clashes;   // (cable, connector)
    std::map<std::pair<int, int>, int> crossing_count;  // two nets' cables crossing on one side
    for (std::size_t i = 0; i < offered.size(); ++i) {
        const cable_candidate& ci = offered[i].cable;
        for (std::size_t j = i + 1; j < offered.size(); ++j) {
            const cable_candidate& cj = offered[j].cable;
            if (ci.face != cj.face) continue;
            const std::pair<int, int> pair{static_cast<int>(i), static_cast<int>(j)};
            const bool same_net = offered[i].net == offered[j].net;
            if (holes_clash(ci, cj, p.wire_pitch()) || (!same_net && strips_clash(ci, cj, p.cableDiameter)))
                clashes.push_back(pair);
            else if (!same_net)
                if (const int k = crossings(ci, cj); k > 0) crossing_count[pair] = k;
        }
        for (std::size_t c = 0; c < b.connectors.size(); ++c)
            if (b.connector_blocker[c] < 0 && fouls_housing(b, ci, b.connectors[c], p))
                housing_clashes.push_back({static_cast<int>(i), static_cast<int>(c)});
    }

    for (const std::vector<int>& clique : clique_cover(static_cast<int>(offered.size()), clashes)) {
        row r;
        for (const int i : clique) r.push_back({x[i], 1});
        m.add_row(std::move(r), -unlimited, 1);
    }
    for (const auto& [i, c] : housing_clashes) m.add_row({{x[i], 1}, {y[c], 1}}, -unlimited, 1);

    // w is 1 when both crossing cables are chosen
    for (const auto& [ij, k] : crossing_count) {
        const int w = m.add_var(p.wCross * k, 0, 1, false);
        m.add_row({{x[ij.first], 1}, {x[ij.second], 1}, {w, -1}}, -unlimited, 1);
    }

    const auto read = [&](const milp_result& r) {
        selection s;
        s.status = r.status;
        if (r.status != milp_status::optimal && r.status != milp_status::feasible) return s;
        s.objective = r.objective;
        s.gap = r.gap;
        const auto on = [&](int v) { return r.values[v] > 0.5; };
        for (std::size_t i = 0; i < offered.size(); ++i)
            if (on(x[i])) {
                s.cables.push_back(offered[i].cable);
                s.cable_net.push_back(offered[i].net);
            }
        for (std::size_t c = 0; c < b.connectors.size(); ++c)
            if (on(y[c])) s.connectors.push_back(static_cast<int>(c));
        for (std::size_t q = 0; q < b.pogos.size(); ++q)
            for (int n = 0; n < nets; ++n)
                if (on(z[q][n])) s.pogo_use.push_back({static_cast<int>(q), n});
        for (const auto& [pin, var] : skips)
            if (on(var)) s.skipped.push_back(pin);
        return s;
    };
    milp_options mo;
    mo.time_limit = o.time_limit;
    mo.rel_gap = p.milpGap;
    if (o.on_better) mo.on_better = [&](const milp_result& r) { o.on_better(read(r)); };
    return read(solve_milp(m, mo));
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
    for (const auto& [q, n] : s.pogo_use) routes[n].edges.push_back(q);
    return routes;
}

}  // namespace chitos
