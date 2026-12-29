#include "routing/tile_router.hpp"

#include <algorithm>
#include <array>
#include <limits>
#include <map>
#include <numeric>
#include <optional>
#include <random>
#include <set>

#include "routing/joint_plan.hpp"
#include "geometry/overlap.hpp"
#include "geometry/plane.hpp"
#include "parts/pogo.hpp"

namespace chitos {

namespace {

constexpr int most_plans = 64;          // to try
constexpr int crossings_more = 1;       // than the best plan has, for a plan worth a try
constexpr int plans_without_gain = 6;   // until the search for a better one ends
constexpr std::size_t plans_to_compare = 16;
constexpr std::size_t plans_to_finish = 3;
constexpr int tries_to_compare = 10;    // per tile without a gain, until plans are compared
constexpr int tries_to_finish = 120;    // the same, until the best plans are as cheap as they get
constexpr int ways_to_weigh = 6;        // for every other try, which takes the one that looks cheapest
constexpr std::size_t ways_to_try = 8;  // over a joint, of those its nets can take
constexpr double noise = 0.6;           // most that a link's price is raised by when the next one is chosen
constexpr double yield = 0.5;           // chance that a cable makes way for one that is stuck
// Steps for a tile with its crossings and for a whole plan, the next if no plan works out.
constexpr std::array<std::pair<int, int>, 3> efforts{{{100, 1500}, {100, 6000}, {400, 24000}}};

// The shapes closed by some connectors and by the shapes of cables that are down.
struct closure {
    shape_set shapes;
    std::vector<int> by{};  // sorted: shapes, and connectors as -1 - c
};

// Lays single cables on one tile.
class tile_space {
public:
    tile_space(const board& b, int face) : b_{b}, face_{face}, point_of_(b.graph.nodes.size(), -1)
    {
        const std::vector<solder_point> points = solder_points(b, face);
        for (std::size_t i = 0; i < points.size(); ++i) point_of_[points[i].node] = static_cast<int>(i);
        const face_sides space = face_free_space(b, face);
        graph_ = build_cable_graph(space, slots_on(b, space, points), points, b.params);
        under_shape_.resize(graph_.shapes.size());
        under_connector_.resize(b.connectors.size());
        under_slot_.resize(places());
        prices_.assign(points.size() * points.size(), unknown);
        answers_.resize(points.size() * points.size());
        for (int i = 0; i < static_cast<int>(graph_.shapes.size()); ++i) {
            const cable_candidate c = cable_piece(graph_, i);
            for (const vec2& h : c.holes) holes_.push_back({h, i});
            for (const cable_segment& s : c.segments) pieces_[s.side == layer_side::top ? 0 : 1].push_back({s, i});
        }
    }

    closure open() const { return {shape_set{graph_.shapes.size()}}; }

    // Closes what a cable of these shapes is in the way of.
    void close_under(const cable_path& c, closure& closed)
    {
        for (const int i : c.shapes)
            if (add_to(closed.by, i)) closed.shapes.add(under_shape(i));
    }

    void close_under_connector(int c, closure& closed)
    {
        if (add_to(closed.by, -1 - c)) closed.shapes.add(under_connector(c));
    }

    std::optional<cable_path> lay(int from, int to, const closure& closed)
    {
        const int a = point_of_[from];
        const int b = point_of_[to];
        std::vector<answer>& known = answers_[a * graph_.start_of.size() + b];
        // the cheapest cable stays the cheapest when more is closed that is not in its way
        const auto holds = [&](const answer& x) {
            if (x.cable && std::any_of(x.cable->shapes.begin(), x.cable->shapes.end(), [&](int i) { return closed.shapes.has(i); })) return false;
            return std::includes(closed.by.begin(), closed.by.end(), x.closed_by.begin(), x.closed_by.end());
        };
        const auto same = std::find_if(known.rbegin(), known.rend(), holds);
        if (same != known.rend()) return same->cable;
        std::vector<cable_path> found = cable_paths(graph_, face_, a, b, 1, b_.params, &closed.shapes);
        known.push_back({closed.by, found.empty() ? std::nullopt : std::optional{std::move(found.front())}});
        return known.back().cable;
    }

    // Of a cable between them on the bare tile.
    double price(int from, int to)
    {
        const auto [low, high] = std::minmax(point_of_[from], point_of_[to]);
        double& known = prices_[low * graph_.start_of.size() + high];
        if (known == unknown) {
            const auto c = lay(from, to, open());
            known = c ? cable_cost(c->cable, b_.params) : std::numeric_limits<double>::infinity();
        }
        return known;
    }

private:
    static constexpr double unknown = -1;
    struct answer {
        std::vector<int> closed_by;
        std::optional<cable_path> cable;
    };
    const board& b_;
    int face_;
    cable_graph graph_;
    std::vector<int> point_of_;  // per board graph node
    std::array<std::vector<std::pair<cable_segment, int>>, 2> pieces_;  // on the top and on the bottom, with their shapes
    std::vector<std::pair<vec2, int>> holes_;
    std::vector<std::optional<shape_set>> under_slot_;  // per place
    std::vector<std::optional<shape_set>> under_shape_;
    std::vector<std::optional<shape_set>> under_connector_;
    std::vector<double> prices_;                // per two solder points
    std::vector<std::vector<answer>> answers_;  // the same

    static bool add_to(std::vector<int>& sorted, int x)
    {
        const auto at = std::lower_bound(sorted.begin(), sorted.end(), x);
        if (at != sorted.end() && *at == x) return false;
        sorted.insert(at, x);
        return true;
    }

    int places() const { return static_cast<int>(graph_.pos.size()) / 2; }  // each has two nodes

    // The set in `known`, worked out by `close` the first time.
    template <typename Close>
    const shape_set& remember(std::optional<shape_set>& known, const Close& close) const
    {
        if (!known) {
            known = open().shapes;
            close(*known);
        }
        return *known;
    }

    const shape_set& under_connector(int c)
    {
        return remember(under_connector_[c], [&](shape_set& closed) {
            for (int i = 0; i < static_cast<int>(graph_.shapes.size()); ++i) {
                cable_candidate piece = cable_piece(graph_, i);
                piece.face = face_;
                if (fouls_housing(b_, piece, b_.connectors[c])) closed.add(i);
            }
        });
    }

    const shape_set& under_shape(int shape)
    {
        return remember(under_shape_[shape], [&](shape_set& closed) {
            const cable_graph::arc& a = graph_.arcs[graph_.shapes[shape]];
            for (const int end : {a.from, a.to})
                if (graph_.is_hole[end] != 0) closed.add(remember(under_slot_[end / 2], [&](shape_set& s) { close_by_hole(graph_.pos[end], s); }));
            for (int k = 0; k < a.passes; ++k) close_by_hole(a.pass_holes[k], closed);
            for (const cable_segment& s : cable_piece(graph_, shape).segments) close_by_line(s, closed);
        });
    }

    void close_by_hole(const vec2& hole, shape_set& closed) const
    {
        for (const auto& [other, shape] : holes_)
            if ((hole - other).norm() < b_.params.wire_pitch()) closed.add(shape);
    }

    void close_by_line(const cable_segment& s, shape_set& closed) const
    {
        for (const auto& [other, shape] : pieces_[s.side == layer_side::top ? 0 : 1])
            if (!closed.has(shape) && cables_clash(s.a, s.b, other.a, other.b, b_.params.cableDiameter)) closed.add(shape);
    }
};

// A connector at a joint, and the pogo pair each net crosses it by. None where no net does.
struct crossing {
    int connector{-1};
    std::vector<std::pair<int, int>> contact;  // net, pair
    auto operator<=>(const crossing&) const = default;
};

// A net on one tile: its pads and one tail per crossing.
struct net_ends {
    int net;
    std::vector<int> nodes;
};

struct laid_cable {
    int net;
    std::size_t from;  // places among the net's ends on the tile
    std::size_t to;
    cable_path path;
};

// Joins the ends of every net on one tile, taking cables up again that are in the way.
class tile_wiring {
public:
    tile_wiring(const board& b, tile_space& space, const std::vector<net_ends>& ends, const std::vector<int>& connectors, unsigned seed)
        : b_{b}, space_{space}, ends_{ends}, bare_{space.open()}, closed_{bare_}, random_{seed}
    {
        for (const int c : connectors) {
            space.close_under_connector(c, bare_);
            for (const int q : b.connectors[c].pairs) tails_.insert(tails_.end(), {b.pogo_pin_nodes[q], b.pogo_pad_nodes[q]});
        }
    }

    // Goes on from an old wiring with some of its cables taken up.
    void loosen(const std::vector<laid_cable>& old)
    {
        for (const laid_cable& c : old)
            if (roll() >= yield) laid_.push_back(c);
    }

    std::optional<std::vector<laid_cable>> run(int steps, const std::function<bool()>& stop)
    {
        close_under_laid();
        while (steps-- > 0 && !stop()) {
            if (const auto next = next_link()) {
                if (!lay(*next, closed_)) stuck_.push_back(*next);
            } else if (all_joined()) {
                return std::move(laid_);
            } else if (!clear_a_way()) {
                return std::nullopt;
            }
        }
        return std::nullopt;
    }

private:
    struct link {
        std::size_t net;  // place among the tile's
        std::size_t from;
        std::size_t to;
        bool operator==(const link&) const = default;
    };

    const board& b_;
    tile_space& space_;
    const std::vector<net_ends>& ends_;
    closure bare_;            // what the connectors close
    closure closed_;          // and the cables that are down
    std::vector<int> tails_;  // they take one cable
    std::vector<laid_cable> laid_;
    std::vector<link> stuck_;     // with the cables that are down
    std::vector<link> hopeless_;  // on the tile with only its connectors
    std::mt19937 random_;

    double roll() { return static_cast<double>(random_() % 10000) / 10000; }

    static bool among(const std::vector<link>& links, const link& l) { return std::find(links.begin(), links.end(), l) != links.end(); }

    // Cables an end still takes.
    int spare(int v) const
    {
        const node& n = b_.graph.nodes[v];
        const bool tail = std::find(tails_.begin(), tails_.end(), v) != tails_.end();
        const int most = tail ? 1 : n.cable_limit < 0 ? static_cast<int>(ends_.size() * b_.graph.nodes.size()) : n.cable_limit;
        return most - static_cast<int>(std::count_if(laid_.begin(), laid_.end(), [&](const laid_cable& c) { return c.path.cable.from == v || c.path.cable.to == v; }));
    }

    // Per end of a net, the piece of the net it hangs on: the place of one of the piece's ends.
    std::vector<std::size_t> pieces(std::size_t net) const
    {
        const std::vector<int>& nodes = ends_[net].nodes;
        std::vector<std::size_t> of(nodes.size());
        for (std::size_t i = 0; i < nodes.size(); ++i) {
            of[i] = 0;
            while (b_.graph.nodes[nodes[of[i]]].resource != b_.graph.nodes[nodes[i]].resource) ++of[i];
        }
        for (const laid_cable& c : laid_)
            if (c.net == ends_[net].net) std::replace(of.begin(), of.end(), std::size_t{of[c.from]}, std::size_t{of[c.to]});
        return of;
    }

    bool all_joined() const
    {
        for (std::size_t n = 0; n < ends_.size(); ++n) {
            const auto of = pieces(n);
            if (std::count(of.begin(), of.end(), of.front()) < static_cast<long>(of.size())) return false;
        }
        return true;
    }

    // The links that could be next: between two pieces of a net, with ends left on each for the rest.
    std::vector<link> links() const
    {
        std::vector<link> out;
        for (std::size_t n = 0; n < ends_.size(); ++n) {
            const std::vector<std::size_t> of = pieces(n);
            const std::size_t ends = of.size();
            const long count = static_cast<long>(std::set<std::size_t>(of.begin(), of.end()).size());
            if (count < 2) continue;
            std::vector<int> spares;
            std::vector<int> left(ends, 0);  // per piece
            for (std::size_t i = 0; i < ends; ++i) {
                spares.push_back(spare(ends_[n].nodes[i]));
                left[of[i]] += spares[i];
            }
            const int total = std::accumulate(spares.begin(), spares.end(), 0);
            for (std::size_t i = 0; i < ends; ++i)
                for (std::size_t j = i + 1; j < ends; ++j) {
                    if (of[i] == of[j] || spares[i] < 1 || spares[j] < 1 || among(hopeless_, {n, i, j})) continue;
                    if (count > 2 && (left[of[i]] + left[of[j]] < 3 || total - 2 < 2 * (count - 2))) continue;
                    out.push_back({n, i, j});
                }
        }
        return out;
    }

    std::optional<link> next_link()
    {
        std::optional<link> best;
        double least = std::numeric_limits<double>::infinity();
        for (const link& l : links()) {
            if (among(stuck_, l)) continue;
            const double price = space_.price(ends_[l.net].nodes[l.from], ends_[l.net].nodes[l.to]) * (1 + noise * roll());
            if (price >= least) continue;
            least = price;
            best = l;
        }
        return best;
    }

    bool lay(const link& l, const closure& closed)
    {
        std::optional<cable_path> c = space_.lay(ends_[l.net].nodes[l.from], ends_[l.net].nodes[l.to], closed);
        if (!c) return false;
        space_.close_under(*c, closed_);
        laid_.push_back({ends_[l.net].net, l.from, l.to, std::move(*c)});
        return true;
    }

    void close_under_laid()
    {
        closed_ = bare_;
        for (const laid_cable& c : laid_) space_.close_under(c.path, closed_);
    }

    // Lays a link that is stuck and takes up what it runs into, or any cable if there is no link left at all.
    bool clear_a_way()
    {
        stuck_.clear();
        const std::vector<link> open = links();
        if (open.empty()) {
            if (laid_.empty()) return false;
            laid_.erase(laid_.begin() + static_cast<long>(random_() % laid_.size()));
            close_under_laid();
            return true;
        }
        const link l = open[random_() % open.size()];
        closure closed = bare_;
        for (const laid_cable& c : laid_)
            if (roll() >= yield) space_.close_under(c.path, closed);
        if (!lay(l, closed) && !lay(l, bare_)) {
            hopeless_.push_back(l);
            return true;
        }
        const cable_candidate now = laid_.back().path.cable;
        const auto in_the_way = [&](const laid_cable& c) { return cables_clash(c.path.cable, now, b_.params); };
        laid_.erase(std::remove_if(laid_.begin(), laid_.end() - 1, in_the_way), laid_.end() - 1);
        close_under_laid();
        return true;
    }
};

class tile_router {
public:
    tile_router(const board& b, const std::vector<net_pin>& lost, const std::function<bool()>& stop) : b_{b}, lost_{lost}, stop_{stop}, random_{1}
    {
        rivals_ = find_clashes(b, {}).rivals;
        for (int f = 0; f < static_cast<int>(b.net.faces.size()); ++f) spaces_.emplace_back(b, f);
        pads_.resize(b.net.faces.size());
        for (int n = 0; n < static_cast<int>(b.terminals.size()); ++n) {
            std::vector<int> nodes;
            std::set<int> pins;
            for (const int v : b.terminals[n].nodes) {
                if (std::find(lost.begin(), lost.end(), net_pin{n, b.graph.nodes[v].resource}) != lost.end()) continue;
                nodes.push_back(v);
                pins.insert(b.graph.nodes[v].resource);
            }
            if (pins.size() < 2) continue;
            for (const int v : nodes) {
                std::vector<net_ends>& here = pads_[b.graph.nodes[v].face];
                if (here.empty() || here.back().net != n) here.push_back({n, {}});
                here.back().nodes.push_back(v);
            }
        }
        for (int c = 0; c < static_cast<int>(b.connectors.size()); ++c)
            if (b.connector_blocker[c] < 0) at_joint_[b.connectors[c].seam].push_back(c);
    }

    // Calls on_better with the first routing it finds and with each cheaper one.
    void run(const std::function<void(const tiled_routing&)>& on_better)
    {
        const auto all_plans = joint_plans(b_, rivals_, lost_, random_);
        double best = std::numeric_limits<double>::infinity();
        const auto show = [&] {
            const double now = cost();
            if (now >= best) return false;
            best = now;
            on_better(routing());
            return true;
        };
        for (const auto& [per_tile, per_plan] : efforts) {
            steps_ = per_tile;
            left_ = unlimited;
            if (!every_tile_alone()) continue;
            std::multimap<double, plan> compared;
            int idle = 0;
            const auto enough = [&] { return stop_() || compared.size() == plans_to_compare || (!compared.empty() && idle > plans_without_gain); };
            auto plans = all_plans;
            int last = -1;  // of the numbers of crossings, tried in turn, as the fewest are the cheapest but may not fit
            int most = std::numeric_limits<int>::max();
            for (int tried = 0; tried < most_plans && !enough(); ++tried) {
                auto of = plans.upper_bound(last);
                if (of == plans.end() || of->first > most) of = plans.begin();
                if (of == plans.end() || of->first > most) {
                    if (compared.empty()) break;
                    // the same plans again, as they can come out cheaper the next time
                    plans = {all_plans.begin(), all_plans.upper_bound(most - crossings_more)};
                    of = plans.begin();
                }
                last = of->first;
                set_out(of->second.back());
                of->second.pop_back();
                if (of->second.empty()) plans.erase(of);
                left_ = per_plan;
                const bool wired = wire(root_, {});
                left_ = unlimited;
                if (!wired) continue;
                ++idle;
                const bool first = show();
                make_cheaper(tries_to_compare);
                if (show() || first) {
                    idle = 0;
                    most = last + crossings_more;
                }
                compared.emplace(cost(), plan_);
            }
            if (compared.empty()) continue;
            if (compared.size() > plans_to_finish) compared.erase(std::next(compared.begin(), plans_to_finish), compared.end());
            for (const auto& [_, rough] : compared) {
                plan_ = rough;
                make_cheaper(tries_to_finish);
                show();
            }
            return;
        }
    }

private:
    using tile_key = std::pair<int, std::vector<crossing>>;
    struct wired {
        int steps{};  // spent on it, if it failed
        std::optional<std::vector<laid_cable>> cables;
        double cost{std::numeric_limits<double>::infinity()};
    };

    const board& b_;
    const std::vector<net_pin>& lost_;
    const std::function<bool()>& stop_;
    std::mt19937 random_;
    std::vector<tile_space> spaces_;
    std::vector<std::vector<net_ends>> pads_;    // per tile, by net
    std::vector<std::vector<int>> rivals_;       // per connector
    std::map<int, std::vector<int>> at_joint_;   // connectors
    std::map<tile_key, wired> tried_;

    static constexpr long unlimited = std::numeric_limits<long>::max();
    int steps_{};
    long left_{unlimited};  // steps before a plan is given up
    // of the search for the plan's first wiring
    int root_{};
    std::vector<std::vector<int>> below_;      // per tile, joints to the tiles after it
    std::set<std::pair<int, crossing>> dead_;  // tile and the way into it that nothing after it fits

    // Which joints link the tiles, and how.
    struct plan {
        std::vector<std::vector<int>> at_tile;      // per tile, its joints
        std::map<int, std::vector<crossing>> ways;  // per joint
        std::map<int, crossing> chosen;             // per joint
    };
    plan plan_;

    int contact_node(int connector, int pair, int tile) const
    {
        return b_.connectors[connector].pin_face == tile ? b_.pogo_pin_nodes[pair] : b_.pogo_pad_nodes[pair];
    }

    std::array<int, 2> tiles_at(int joint) const
    {
        const pogo_connector& c = b_.connectors[at_joint_.at(joint).front()];
        return {c.pin_face, c.pad_face};
    }

    int beyond(int joint, int tile) const
    {
        const auto [a, b] = tiles_at(joint);
        return a == tile ? b : a;
    }

    void set_out(const std::vector<int>& joints)
    {
        dead_.clear();
        below_.assign(pads_.size(), {});
        plan_ = {std::vector<std::vector<int>>(pads_.size()), {}, {}};
        for (const int j : joints) {
            for (const int t : tiles_at(j)) plan_.at_tile[t].push_back(j);
        }
        const auto fewer = [](const auto& x, const auto& y) { return x.size() < y.size(); };
        root_ = static_cast<int>(std::max_element(plan_.at_tile.begin(), plan_.at_tile.end(), fewer) - plan_.at_tile.begin());
        std::map<int, int> all;
        for (const auto& pads : pads_)
            for (const auto& [n, nodes] : pads) all[n] += static_cast<int>(nodes.size());
        go_below(root_, -1, all);
    }

    // Sets the order of the tiles from this one on and the ways over the joints between them. Returns the ends of
    // each net there, of `all`.
    std::map<int, int> go_below(int tile, int from, const std::map<int, int>& all)
    {
        std::map<int, int> count;
        for (const auto& [n, nodes] : pads_[tile]) count[n] += static_cast<int>(nodes.size());
        for (const int j : plan_.at_tile[tile]) {
            if (j == from) continue;
            below_[tile].push_back(j);
            std::vector<int> crossing_nets;
            for (const auto& [n, k] : go_below(beyond(j, tile), j, all)) {
                count[n] += k;
                if (k < all.at(n)) crossing_nets.push_back(n);
            }
            plan_.ways[j] = ways_over(j, crossing_nets);
        }
        return count;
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
                for (std::size_t k = 0; k < nets.size(); ++k) x.contact.push_back({nets[k], pairs[k]});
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
        if (!in.empty() && left_ > 0 && !stop_()) dead_.insert({tile, in.front()});
        return false;
    }

    bool choose(int tile, std::vector<crossing> at, std::size_t k)
    {
        const std::vector<int>& joints = below_[tile];
        if (k < joints.size()) {
            const std::vector<crossing>& ways = plan_.ways[joints[k]];
            for (std::size_t i = 0; i < std::min(ways.size(), ways_to_try); ++i) {
                const crossing& x = ways[i];
                if (!stands_with(x, at) || dead_.count({beyond(joints[k], tile), x})) continue;
                at.push_back(x);
                // a tail is the end of its cable, so what fits with all crossings fits without some of them
                if ((k + 1 == joints.size() || wiring(tile, at).cables) && choose(tile, at, k + 1)) return true;
                at.pop_back();
                if (left_ <= 0 || stop_()) return false;
            }
            return false;
        }
        if (!wiring(tile, at).cables) return false;
        for (std::size_t i = 0; i < joints.size(); ++i) {
            const crossing& x = at[at.size() - joints.size() + i];
            if (!wire(beyond(joints[i], tile), {x})) return false;
            plan_.chosen[joints[i]] = x;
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
        std::vector<net_ends> ends = pads_[tile];
        std::vector<int> connectors;
        for (const crossing& x : at) {
            if (x.connector < 0) continue;
            connectors.push_back(x.connector);
            for (const auto& [n, q] : x.contact) {
                auto of_net = std::lower_bound(ends.begin(), ends.end(), n, [](const net_ends& e, int net) { return e.net < net; });
                if (of_net == ends.end() || of_net->net != n) of_net = ends.insert(of_net, {n, {}});
                of_net->nodes.push_back(contact_node(x.connector, q, tile));
            }
        }
                tile_wiring wiring{b_, spaces_[tile], ends, connectors, static_cast<unsigned>(random_())};
        if (w.cables) wiring.loosen(*w.cables);
        auto cables = wiring.run(steps_, [&] { return left_-- <= 0 || stop_(); });
        if (left_ > 0) w.steps = std::max(w.steps, steps_);
        if (!cables) return false;
        double cost = 0;
        for (const laid_cable& c : *cables) cost += cable_cost(c.path.cable, b_.params);
        if (cost >= w.cost) return false;
        w.cost = cost;
        w.cables = std::move(cables);
        return true;
    }

    std::vector<crossing> crossings_at(int tile) const
    {
        std::vector<crossing> out;
        for (const int j : plan_.at_tile[tile]) out.push_back(plan_.chosen.at(j));
        return out;
    }

    // Tries another wiring of a tile with the crossings chosen there.
    bool wire_better(int tile)
    {
        std::vector<crossing> at = crossings_at(tile);
        std::sort(at.begin(), at.end());
        return wire_again(tile, at, tried_[{tile, at}]);
    }

    double cost()
    {
        double out = 0;
        for (int t = 0; t < static_cast<int>(pads_.size()); ++t) out += wiring(t, crossings_at(t)).cost;
        for (const auto& [j, x] : plan_.chosen)
            if (!x.contact.empty()) out += b_.params.wConnector + b_.params.wPogo * static_cast<double>(x.contact.size());
        return out;
    }

    tiled_routing routing()
    {
        tiled_routing out;
        out.cost = cost();
        for (int t = 0; t < static_cast<int>(pads_.size()); ++t) {
            for (const laid_cable& c : *wiring(t, crossings_at(t)).cables) out.cables.push_back({c.path.cable, c.net});
        }
        for (const auto& [j, x] : plan_.chosen)
            for (const auto& [n, q] : x.contact) out.pogo_use.push_back({q, n});
        return out;
    }

    // Tries other crossings at the joints and other wirings of the tiles until none has helped for a while.
    void make_cheaper(int tries_per_tile)
    {
        const int patience = tries_per_tile * static_cast<int>(pads_.size());
        for (int idle = 0; idle < patience && !stop_(); ++idle) {
            const int tile = static_cast<int>(random_() % pads_.size());
            if (plan_.at_tile[tile].empty()) continue;
            if (random_() % 2 == 0) {
                if (wire_better(tile)) idle = 0;
                continue;
            }
            const int joint = plan_.at_tile[tile][random_() % plan_.at_tile[tile].size()];
            const crossing old = plan_.chosen.at(joint);
            const crossing next = promising_way(joint, random_() % 2 == 0 ? 1 : ways_to_weigh);
            if (next == old) continue;
            const double before = cost_around(joint);
            plan_.chosen[joint] = next;
            // the wiring of the old one has had many tries
            if (cost_around(joint) < std::numeric_limits<double>::infinity())
                for (const int t : tiles_at(joint)) wire_better(t);
            if (cost_around(joint) < before) {
                idle = 0;
            } else {
                plan_.chosen[joint] = old;
            }
        }
    }

    // The one of `draws` random ways over a joint whose contacts are cheapest to reach from the pads on the bare tiles.
    crossing promising_way(int joint, int draws)
    {
        std::pair<double, crossing> best{std::numeric_limits<double>::infinity(), plan_.chosen.at(joint)};
        for (int k = 0; k < draws; ++k) {
            const crossing& x = plan_.ways[joint][random_() % plan_.ways[joint].size()];
            double price = 0;
            for (const int tile : tiles_at(joint))
                for (const auto& [n, q] : x.contact) {
                    const auto here = std::find_if(pads_[tile].begin(), pads_[tile].end(), [&](const net_ends& e) { return e.net == n; });
                    if (here == pads_[tile].end()) continue;
                    double least = std::numeric_limits<double>::infinity();
                    for (const int v : here->nodes) least = std::min(least, spaces_[tile].price(v, contact_node(x.connector, q, tile)));
                    price += least;
                }
            if (x != plan_.chosen.at(joint) && price < best.first) best = {price, x};
        }
        return best.second;
    }

    // Of the two tiles at a joint, infinite where housings clash.
    double cost_around(int joint)
    {
        double out = 0;
        for (const int tile : tiles_at(joint)) {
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
