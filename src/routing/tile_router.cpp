#include "routing/tile_router.hpp"

#include <algorithm>
#include <cstdint>
#include <limits>
#include <map>
#include <optional>
#include <random>
#include <set>

#include "routing/joint_plan.hpp"
#include "parts/pogo.hpp"

namespace chitos {

namespace {

constexpr int most_plans = 64;
constexpr int plans_to_compare = 16;
constexpr int first_steps = 100;        // per tile and its crossings, more if no plan works out
constexpr std::size_t ways_to_try = 8;  // over a joint, of those its nets can take
constexpr int tries_per_tile = 80;      // without a gain, until a plan is as cheap as it gets
constexpr double noise = 0.6;           // most that a link's price is raised by when the next one is chosen
constexpr double yield = 0.5;           // chance that a cable makes way for one that is stuck

// Per arc of a tile's graph, whether it is closed.
class mask {
public:
    explicit mask(std::size_t arcs) : bits_((arcs + 63) / 64, 0) {}

    void close(std::size_t arc) { bits_[arc / 64] |= std::uint64_t{1} << (arc % 64); }
    void close(const mask& more)
    {
        for (std::size_t i = 0; i < bits_.size(); ++i) bits_[i] |= more.bits_[i];
    }
    bool closed(std::size_t arc) const { return (bits_[arc / 64] >> (arc % 64) & 1) != 0; }

private:
    std::vector<std::uint64_t> bits_;
};

// Around a cable's holes and lines.
struct box {
    vec2 low{vec2::Constant(std::numeric_limits<double>::infinity())};
    vec2 high{vec2::Constant(-std::numeric_limits<double>::infinity())};

    explicit box(const cable_candidate& c)
    {
        for (const cable_segment& s : c.segments)
            for (const vec2& q : {s.a, s.b}) {
                low = low.cwiseMin(q);
                high = high.cwiseMax(q);
            }
    }
    bool within(const box& o, double gap) const { return ((low - o.high).array() < gap).all() && ((o.low - high).array() < gap).all(); }
};

// Lays single cables on one tile.
class tile_space {
public:
    tile_space(const board& b, int face) : b_{b}, face_{face}, p_{b.params}
    {
        p_.cableCandidates = 1;
        const std::vector<solder_point> points = solder_points(b, face);
        for (int i = 0; i < static_cast<int>(points.size()); ++i) point_of_[points[i].node] = i;
        const face_sides space = face_free_space(b, face);
        graph_ = build_cable_graph(space, slots_on(b, space, points), points, p_);
        for (int v = 0; v < static_cast<int>(graph_.out.size()); ++v) {
            first_arc_.push_back(static_cast<int>(pieces_.size()));
            for (int i = 0; i < static_cast<int>(graph_.out[v].size()); ++i) {
                pieces_.push_back(cable_piece(graph_, v, i));
                pieces_.back().face = face;
                boxes_.emplace_back(pieces_.back());
            }
        }
    }

    mask open() const { return mask{pieces_.size()}; }

    const mask& under(const cable_candidate& c)
    {
        std::vector<double> key{static_cast<double>(c.from), static_cast<double>(c.to)};
        for (const vec2& h : c.holes) key.insert(key.end(), {h.x(), h.y()});
        const box around{c};
        const double reach = std::max(p_.wire_pitch(), p_.cableDiameter);
        return remember(under_cable_, key, [&](std::size_t i) { return around.within(boxes_[i], reach) && cables_clash(pieces_[i], c, p_); });
    }

    const mask& under_connector(int c)
    {
        return remember(under_connector_, c, [&](std::size_t i) { return fouls_housing(b_, pieces_[i], b_.connectors[c]); });
    }

    std::optional<cable_candidate> lay(int from, int to, const mask& closed)
    {
        const int goal = point_of_.at(to);
        const auto [costs, fresh] = costs_.try_emplace(goal);
        if (fresh) costs->second = costs_to(graph_, goal, p_);
        std::vector<cable_candidate> found = cable_candidates(graph_, face_, point_of_.at(from), goal, p_,
                                                              [&](int node, int arc) { return closed.closed(static_cast<std::size_t>(first_arc_[node] + arc)); },
                                                              costs->second);
        if (found.empty()) return std::nullopt;
        return std::move(found.front());
    }

    // Of a cable between them on the bare tile.
    double price(int from, int to)
    {
        const auto [it, fresh] = prices_.try_emplace(std::minmax(from, to));
        if (fresh) {
            const auto c = lay(from, to, open());
            it->second = c ? p_.wLen * c->length + p_.wHole * static_cast<double>(c->holes.size()) : std::numeric_limits<double>::infinity();
        }
        return it->second;
    }

private:
    const board& b_;
    int face_;
    params p_;
    cable_graph graph_;
    std::map<int, int> point_of_;          // per board graph node
    std::vector<int> first_arc_;           // per graph node, its first arc's place among all
    std::vector<cable_candidate> pieces_;  // per arc
    std::vector<box> boxes_;
    std::map<int, mask> under_connector_;
    std::map<std::vector<double>, mask> under_cable_;  // by its ends and holes
    std::map<std::pair<int, int>, double> prices_;
    std::map<int, std::vector<double>> costs_;         // to each solder point

    template <typename Key, typename Bars>
    const mask& remember(std::map<Key, mask>& known, const Key& key, const Bars& bars) const
    {
        const auto [it, fresh] = known.try_emplace(key, open());
        if (fresh)
            for (std::size_t i = 0; i < pieces_.size(); ++i)
                if (!pieces_[i].segments.empty() && bars(i)) it->second.close(i);
        return it->second;
    }
};

// A connector at a joint, and the pogo pair each net crosses it by. None where no net does.
struct crossing {
    int connector{-1};
    std::map<int, int> contact;  // per net
    auto operator<=>(const crossing&) const = default;
};

// Joins the ends of every net on one tile, taking cables up again that are in the way.
class tile_wiring {
public:
    // Per net, its pads on the tile and one tail per crossing.
    using net_ends = std::map<int, std::vector<int>>;

    tile_wiring(const board& b, tile_space& space, const net_ends& ends, const std::vector<int>& connectors, unsigned seed)
        : b_{b}, space_{space}, ends_{ends}, bare_{space.open()}, random_{seed}
    {
        for (const int c : connectors) {
            bare_.close(space.under_connector(c));
            for (const int q : b.connectors[c].pairs) tails_.insert({b.pogo_pin_nodes[q], b.pogo_pad_nodes[q]});
        }
    }

    // Goes on from an old wiring with some of its cables taken up.
    void loosen(const std::vector<offered_cable>& old)
    {
        for (const offered_cable& c : old)
            if (roll() >= yield) laid_.push_back({c.net, c.cable});
    }

    std::optional<std::vector<offered_cable>> run(int steps, const std::function<bool()>& stop)
    {
        while (steps-- > 0 && !stop()) {
            const auto next = next_link();
            if (!next) {
                if (all_joined()) {
                    std::vector<offered_cable> out;
                    for (const cable& c : laid_) out.push_back({c.shape, c.net});
                    return out;
                }
                if (!clear_a_way()) return std::nullopt;
                continue;
            }
            mask closed = bare_;
            for (const cable& c : laid_) closed.close(space_.under(c.shape));
            if (!lay(*next, closed)) stuck_.insert(*next);
        }
        return std::nullopt;
    }

private:
    struct link {
        int net;
        int from;
        int to;
        auto operator<=>(const link&) const = default;
    };
    struct cable {
        int net;
        cable_candidate shape;
    };

    const board& b_;
    tile_space& space_;
    const net_ends& ends_;
    mask bare_;            // what the connectors close
    std::set<int> tails_;  // they take one cable
    std::vector<cable> laid_;
    std::set<link> stuck_;     // with the cables that are down
    std::set<link> hopeless_;  // on the tile with only its connectors
    std::mt19937 random_;

    double roll() { return static_cast<double>(random_() % 10000) / 10000; }

    int metal(int v) const { return b_.graph.nodes[v].resource; }

    int spare(int v) const
    {
        const node& n = b_.graph.nodes[v];
        const int most = tails_.count(v) ? 1 : n.cable_limit < 0 ? static_cast<int>(ends_.size() * b_.graph.nodes.size()) : n.cable_limit;
        return most - static_cast<int>(std::count_if(laid_.begin(), laid_.end(), [&](const cable& c) { return c.shape.from == v || c.shape.to == v; }));
    }

    // Per end, the piece of the net it hangs on.
    std::map<int, int> pieces(int net) const
    {
        std::map<int, int> of;  // per metal
        for (const int v : ends_.at(net)) of[metal(v)] = metal(v);
        for (const cable& c : laid_) {
            if (c.net != net) continue;
            const int x = of.at(metal(c.shape.from));
            const int y = of.at(metal(c.shape.to));
            for (auto& [_, piece] : of)
                if (piece == x) piece = y;
        }
        return of;
    }

    bool all_joined() const
    {
        return std::all_of(ends_.begin(), ends_.end(), [&](const auto& e) {
            const auto of = pieces(e.first);
            return std::all_of(of.begin(), of.end(), [&](const auto& m) { return m.second == of.begin()->second; });
        });
    }

    // The links that could be next: between two pieces of a net, with ends left on each for the rest.
    std::vector<link> links() const
    {
        std::vector<link> out;
        for (const auto& [net, ends] : ends_) {
            const std::map<int, int> of = pieces(net);
            std::map<int, int> left;  // per piece, cables it still takes
            for (const int v : ends) left[of.at(metal(v))] += spare(v);
            const int count = static_cast<int>(left.size());
            if (count < 2) continue;
            int total = 0;
            for (const auto& [_, n] : left) total += n;
            for (std::size_t i = 0; i < ends.size(); ++i)
                for (std::size_t j = i + 1; j < ends.size(); ++j) {
                    const int x = of.at(metal(ends[i]));
                    const int y = of.at(metal(ends[j]));
                    if (x == y || spare(ends[i]) < 1 || spare(ends[j]) < 1 || hopeless_.count({net, ends[i], ends[j]})) continue;
                    if (count > 2 && (left[x] + left[y] < 3 || total - 2 < 2 * (count - 2))) continue;
                    out.push_back({net, ends[i], ends[j]});
                }
        }
        return out;
    }

    std::optional<link> next_link()
    {
        std::optional<link> best;
        double least = std::numeric_limits<double>::infinity();
        for (const link& l : links()) {
            if (stuck_.count(l)) continue;
            const double price = space_.price(l.from, l.to) * (1 + noise * roll());
            if (price >= least) continue;
            least = price;
            best = l;
        }
        return best;
    }

    bool lay(const link& l, const mask& closed)
    {
        std::optional<cable_candidate> c = space_.lay(l.from, l.to, closed);
        if (!c) return false;
        laid_.push_back({l.net, std::move(*c)});
        return true;
    }

    // Lays a link that is stuck and takes up what it runs into, or any cable if there is no link left at all.
    bool clear_a_way()
    {
        stuck_.clear();
        const std::vector<link> open = links();
        if (open.empty()) {
            if (laid_.empty()) return false;
            laid_.erase(laid_.begin() + static_cast<long>(random_() % laid_.size()));
            return true;
        }
        const link l = open[random_() % open.size()];
        mask closed = bare_;
        for (const cable& c : laid_)
            if (roll() >= yield) closed.close(space_.under(c.shape));
        if (!lay(l, closed) && !lay(l, bare_)) {
            hopeless_.insert(l);
            return true;
        }
        const cable_candidate& now = laid_.back().shape;
        std::vector<cable> kept;
        for (std::size_t i = 0; i + 1 < laid_.size(); ++i)
            if (!cables_clash(laid_[i].shape, now, b_.params)) kept.push_back(std::move(laid_[i]));
        kept.push_back(std::move(laid_.back()));
        laid_ = std::move(kept);
        return true;
    }
};

class tile_router {
public:
    tile_router(const board& b, const std::vector<net_pin>& lost, const std::function<bool()>& stop) : b_{b}, lost_{lost}, stop_{stop}, random_{1}
    {
        for (int f = 0; f < static_cast<int>(b.net.faces.size()); ++f) spaces_.emplace_back(b, f);
        pads_.resize(b.net.faces.size());
        rivals_.resize(b.connectors.size());
        for (std::size_t c = 0; c < b.connectors.size(); ++c)
            for (std::size_t d = 0; d < b.connectors.size(); ++d)
                if (c != d && pogo_clash(b.connectors[c], b.connectors[d], b.params)) rivals_[c].push_back(static_cast<int>(d));
        for (int n = 0; n < static_cast<int>(b.terminals.size()); ++n) {
            std::vector<int> nodes;
            std::set<int> pins;
            for (const int v : b.terminals[n].nodes) {
                if (std::find(lost.begin(), lost.end(), net_pin{n, b.graph.nodes[v].resource}) != lost.end()) continue;
                nodes.push_back(v);
                pins.insert(b.graph.nodes[v].resource);
            }
            if (pins.size() < 2) continue;
            for (const int v : nodes) pads_[b.graph.nodes[v].face][n].push_back(v);
        }
        for (int c = 0; c < static_cast<int>(b.connectors.size()); ++c)
            if (b.connector_blocker[c] < 0) at_joint_[b.connectors[c].seam].push_back(c);
    }

    // Calls on_better with the first routing it finds and with each cheaper one.
    void run(const std::function<void(const tiled_routing&)>& on_better)
    {
        std::vector<std::vector<int>> plans = joint_plans(b_, rivals_, lost_, most_plans, random_);
        double best = std::numeric_limits<double>::infinity();
        int found = 0;
        for (const int steps : {first_steps, 4 * first_steps}) {
            if (found > 0) return;
            steps_ = steps;
            if (!every_tile_alone()) continue;
            for (const std::vector<int>& joints : plans) {
                if (stop_() || found == plans_to_compare) return;
                set_out(joints, steps);
                if (!wire(root_, {})) continue;
                ++found;
                const auto show = [&] {
                    if (cost() >= best) return;
                    best = cost();
                    on_better(routing());
                };
                show();
                make_cheaper();
                show();
            }
        }
    }

private:
    using tile_key = std::pair<int, std::vector<crossing>>;
    struct wired {
        int steps{};  // spent on it, if it failed
        std::optional<std::vector<offered_cable>> cables;
        double cost{std::numeric_limits<double>::infinity()};
    };

    const board& b_;
    const std::vector<net_pin>& lost_;
    const std::function<bool()>& stop_;
    std::mt19937 random_;
    std::vector<tile_space> spaces_;
    std::vector<tile_wiring::net_ends> pads_;    // per tile
    std::vector<std::vector<int>> rivals_;       // per connector
    std::map<int, std::vector<int>> at_joint_;   // connectors
    std::map<tile_key, wired> tried_;

    // of the current plan
    int steps_{};
    int root_{};
    std::vector<std::vector<int>> below_;        // per tile, joints to the tiles after it
    std::vector<std::vector<int>> at_tile_;      // per tile, its joints
    std::map<int, std::vector<crossing>> ways_;  // per joint
    std::map<int, crossing> chosen_;             // per joint
    std::set<std::pair<int, crossing>> dead_;    // tile and the way into it that nothing after it fits

    int beyond(int joint, int tile) const
    {
        const pogo_connector& c = b_.connectors[at_joint_.at(joint).front()];
        return c.pin_face == tile ? c.pad_face : c.pin_face;
    }

    void set_out(const std::vector<int>& joints, int steps)
    {
        steps_ = steps;
        dead_.clear();
        chosen_.clear();
        ways_.clear();
        below_.assign(pads_.size(), {});
        at_tile_.assign(pads_.size(), {});
        for (const int j : joints) {
            const pogo_connector& c = b_.connectors[at_joint_.at(j).front()];
            at_tile_[c.pin_face].push_back(j);
            at_tile_[c.pad_face].push_back(j);
        }
        const auto fewer = [](const auto& x, const auto& y) { return x.size() < y.size(); };
        root_ = static_cast<int>(std::max_element(at_tile_.begin(), at_tile_.end(), fewer) - at_tile_.begin());
        std::map<int, int> all;
        for (const auto& pads : pads_)
            for (const auto& [n, nodes] : pads) all[n] += static_cast<int>(nodes.size());
        const std::function<std::map<int, int>(int, int)> walk = [&](int tile, int from) {
            std::map<int, int> count;
            for (const auto& [n, nodes] : pads_[tile]) count[n] += static_cast<int>(nodes.size());
            for (const int j : at_tile_[tile]) {
                if (j == from) continue;
                below_[tile].push_back(j);
                const std::map<int, int> there = walk(beyond(j, tile), j);
                std::vector<int> crossing_nets;
                for (const auto& [n, k] : there) {
                    count[n] += k;
                    if (k < all[n]) crossing_nets.push_back(n);
                }
                ways_[j] = ways_over(j, crossing_nets);
            }
            return count;
        };
        walk(root_, -1);
    }

    std::vector<crossing> ways_over(int joint, const std::vector<int>& nets)
    {
        if (nets.empty()) return {crossing{}};
        std::vector<crossing> out;
        for (const int c : at_joint_.at(joint)) {
            std::vector<int> pairs = b_.connectors[c].pairs;
            if (pairs.size() < nets.size()) continue;
            std::sort(pairs.begin(), pairs.end());
            std::set<crossing> seen;
            do {
                crossing x{c, {}};
                for (std::size_t k = 0; k < nets.size(); ++k) x.contact[nets[k]] = pairs[k];
                if (seen.insert(x).second) out.push_back(x);
            } while (std::next_permutation(pairs.begin(), pairs.end()));
        }
        std::shuffle(out.begin(), out.end(), random_);
        return out;
    }

    bool every_tile_alone()
    {
        for (int t = 0; t < static_cast<int>(pads_.size()); ++t)
            if (!wiring(t, {}).cables) return false;
        return true;
    }

    // Wires a tile and all after it, given the way into it.
    bool wire(int tile, const std::vector<crossing>& in)
    {
        if (!in.empty() && dead_.count({tile, in.front()})) return false;
        if (choose(tile, in, 0)) return true;
        if (!in.empty() && !stop_()) dead_.insert({tile, in.front()});
        return false;
    }

    bool choose(int tile, std::vector<crossing> at, std::size_t k)
    {
        const std::vector<int>& joints = below_[tile];
        if (k < joints.size()) {
            const std::vector<crossing>& ways = ways_[joints[k]];
            for (std::size_t i = 0; i < std::min(ways.size(), ways_to_try); ++i) {
                const crossing& x = ways[i];
                if (!stands_with(x, at) || dead_.count({beyond(joints[k], tile), x})) continue;
                at.push_back(x);
                // a tail is the end of its cable, so what fits with all crossings fits without some of them
                if ((k + 1 == joints.size() || wiring(tile, at).cables) && choose(tile, at, k + 1)) return true;
                at.pop_back();
                if (stop_()) return false;
            }
            return false;
        }
        if (!wiring(tile, at).cables) return false;
        for (std::size_t i = 0; i < joints.size(); ++i) {
            const crossing& x = at[at.size() - joints.size() + i];
            if (!wire(beyond(joints[i], tile), {x})) return false;
            chosen_[joints[i]] = x;
        }
        return true;
    }

    bool stands_with(const crossing& x, const std::vector<crossing>& others) const
    {
        if (x.connector < 0) return true;
        const std::vector<int>& foes = rivals_[x.connector];
        return std::none_of(others.begin(), others.end(), [&](const crossing& y) { return std::find(foes.begin(), foes.end(), y.connector) != foes.end(); });
    }

    const wired& wiring(int tile, std::vector<crossing> at)
    {
        std::sort(at.begin(), at.end());
        wired& w = tried_[{tile, at}];
        if (!w.cables && w.steps < steps_) wire_again(tile, at, w);
        return w;
    }

    // Keeps the cheaper of the old wiring and a new one. Returns whether that is the new one.
    bool wire_again(int tile, const std::vector<crossing>& at, wired& w)
    {
        tile_wiring::net_ends ends = pads_[tile];
        std::vector<int> connectors;
        for (const crossing& x : at) {
            if (x.connector < 0) continue;
            connectors.push_back(x.connector);
            for (const auto& [n, q] : x.contact) ends[n].push_back(b_.connectors[x.connector].pin_face == tile ? b_.pogo_pin_nodes[q] : b_.pogo_pad_nodes[q]);
        }
        w.steps = std::max(w.steps, steps_);
        tile_wiring wiring{b_, spaces_[tile], ends, connectors, static_cast<unsigned>(random_())};
        if (w.cables) wiring.loosen(*w.cables);
        auto cables = wiring.run(steps_, stop_);
        if (!cables) return false;
        double cost = 0;
        for (const offered_cable& c : *cables) cost += b_.params.wLen * c.cable.length + b_.params.wHole * static_cast<double>(c.cable.holes.size());
        if (cost >= w.cost) return false;
        w.cost = cost;
        w.cables = std::move(cables);
        return true;
    }

    std::vector<crossing> crossings_at(int tile) const
    {
        std::vector<crossing> out;
        for (const int j : at_tile_[tile]) out.push_back(chosen_.at(j));
        return out;
    }

    double cost()
    {
        double out = 0;
        for (int t = 0; t < static_cast<int>(pads_.size()); ++t) out += wiring(t, crossings_at(t)).cost;
        for (const auto& [j, x] : chosen_)
            if (!x.contact.empty()) out += b_.params.wConnector + b_.params.wPogo * static_cast<double>(x.contact.size());
        return out;
    }

    tiled_routing routing()
    {
        tiled_routing out;
        out.cost = cost();
        for (int t = 0; t < static_cast<int>(pads_.size()); ++t) {
            const auto& cables = *wiring(t, crossings_at(t)).cables;
            out.cables.insert(out.cables.end(), cables.begin(), cables.end());
        }
        for (const auto& [j, x] : chosen_)
            for (const auto& [n, q] : x.contact) out.pogo_use.push_back({q, n});
        return out;
    }

    // Tries other crossings at the joints and other wirings of the tiles until none has helped for a while.
    void make_cheaper()
    {
        const int patience = tries_per_tile * static_cast<int>(pads_.size());
        for (int idle = 0; idle < patience && !stop_(); ++idle) {
            const int tile = static_cast<int>(random_() % pads_.size());
            if (at_tile_[tile].empty()) continue;
            if (random_() % 2 == 0) {
                std::vector<crossing> at = crossings_at(tile);
                std::sort(at.begin(), at.end());
                if (wire_again(tile, at, tried_[{tile, at}])) idle = 0;
                continue;
            }
            const int joint = at_tile_[tile][random_() % at_tile_[tile].size()];
            const crossing old = chosen_.at(joint);
            const crossing next = ways_[joint][random_() % ways_[joint].size()];
            const double before = cost_around(joint);
            chosen_[joint] = next;
            if (next == old || cost_around(joint) >= before) {
                chosen_[joint] = old;
            } else {
                idle = 0;
            }
        }
    }

    // Of the two tiles at a joint, infinite where housings clash.
    double cost_around(int joint)
    {
        double out = 0;
        const pogo_connector& c = b_.connectors[at_joint_.at(joint).front()];
        for (const int tile : {c.pin_face, c.pad_face}) {
            const std::vector<crossing> at = crossings_at(tile);
            for (const crossing& x : at)
                if (!stands_with(x, at)) return std::numeric_limits<double>::infinity();
            out += wiring(tile, at).cost;
        }
        return out;
    }
};

}  // namespace

void route_tile_by_tile(const board& b, const std::vector<net_pin>& lost, const std::function<bool()>& stop,
                        const std::function<void(const tiled_routing&)>& on_better)
{
    tile_router{b, lost, stop}.run(on_better);
}

}  // namespace chitos
