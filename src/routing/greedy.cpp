#include "routing/greedy.hpp"

#include <algorithm>
#include <array>
#include <cstdint>
#include <functional>
#include <limits>
#include <map>
#include <numeric>
#include <optional>
#include <random>

namespace chitos {

namespace {

// mm-equivalent
constexpr double left_out_price = 1000;  // well above any one cable
constexpr double first_heat = 1000;      // how much worse a routing may get at first, falling to 0
constexpr double blame = 40;             // head start a pin gains each time it is left out
constexpr double wanted_now = 200;       // and when something was taken out for it

constexpr double forgiven = 0.95;     // share of the head starts kept from try to try
constexpr double noise = 0.3;         // most that a cable's price is raised by in one try
constexpr double joint_share = 0.3;   // of the tries, that take out both tiles at a joint in use
constexpr int tries_per_run = 4000;
constexpr int ways_to_tear = 4;       // the rest: a tile, a pin's tile, what is in the way of 2 or of 3 of its cables
constexpr double far = std::numeric_limits<double>::infinity();

class greedy_router {
public:
    greedy_router(const board& b, const std::vector<offered_cable>& offered, const clash_table& clashes, const std::vector<net_pin>& lost)
        : b_{b},
          offered_{offered},
          clashes_{clashes},
          contact_of_(b.graph.nodes.size(), -1),
          nodes_of_(b.graph.resource_count),
          weights_(offered.size() + weight_shifts),
          head_start_(b.graph.resource_count),
          joined_(b.graph.resource_count),
          island_(b.net.faces.size()),
          kept_at_(b.graph.nodes.size()),
          torn_(offered.size())
    {
        for (int q = 0; q < static_cast<int>(b.pogos.size()); ++q) contact_of_[b.pogo_pin_nodes[q]] = contact_of_[b.pogo_pad_nodes[q]] = q;
        for (const offered_cable& o : offered) price_.push_back(cable_cost(o.cable, b.params));
        lay_out_clashes();
        nets_.resize(b.terminals.size());
        for (int n = 0; n < static_cast<int>(nets_.size()); ++n) add_net(n, lost);
    }

    // The same seed gives the same tries.
    void restart(unsigned seed)
    {
        random_.seed(seed);
        std::fill(head_start_.begin(), head_start_.end(), 0);
        for (double& w : weights_) w = 1 + noise * roll();
    }

    // Fills up what still hangs together of a routing once the torn cables are out of it.
    greedy_routing rebuild(const greedy_routing& from)
    {
        clear();
        keep(from);
        shift_ = below(weight_shifts);
        while (join_next()) {
        }
        for (int n = 0; n < static_cast<int>(nets_.size()); ++n)
            for (const int pin : nets_[n].pins) {
                const bool left_out = !joined_[pin];
                head_start_[pin] = forgiven * head_start_[pin] + (left_out ? blame : 0);
                if (left_out) out_.skipped.push_back({n, pin});
            }
        return std::move(out_);
    }

    // Marks cables to take out of a routing for another try.
    void tear(const greedy_routing& r)
    {
        const auto clear_tile = [&](int tile) {
            for (const int i : r.cables)
                if (offered_[i].cable.face == tile) torn_[i] = 1;
        };
        if (!r.pogo_use.empty() && roll() < joint_share) {
            const pogo_connector& c = b_.connectors[b_.pogos[any_of(r.pogo_use).first].connector];
            clear_tile(c.pin_face);
            clear_tile(c.pad_face);
            return;
        }
        const int way = below(ways_to_tear);
        if (r.skipped.empty() || way == 0) return clear_tile(below(static_cast<int>(b_.net.faces.size())));
        const net_pin left_out = any_of(r.skipped);
        const int v = any_of(nodes_of_[left_out.pin]);
        head_start_[left_out.pin] += wanted_now;
        const wired_net& net = nets_[left_out.net];
        const std::vector<arc>& to_pin = net.ends[net.place.at(v)].arcs;
        if (way == 1 || to_pin.empty()) return clear_tile(b_.graph.nodes[v].face);
        for (int k = 0; k < way; ++k) {
            const int wanted = any_of(to_pin).cable;
            for (const int i : r.cables)
                if (clash(wanted, i)) torn_[i] = 1;
        }
    }

    // From 0 to 1.
    double roll() { return static_cast<double>(below(steps)) / steps; }

private:
    static constexpr int steps = 10000;
    static constexpr int weight_shifts = 5000;
    static constexpr std::size_t word_bits = 64;
    using word = std::uint64_t;

    // From a joined pin to a new one: cables, and the contacts between them.
    struct way {
        std::vector<int> cables;
        std::vector<int> contacts;
        int pin{};
        double rank{far};
    };

    struct arc {
        int cable{};
        int to{};  // into wired_net::ends
    };

    struct cable_end {
        int node{};
        int contact{-1};  // pogo pair
        int across{-1};   // the end on its other side
        bool wanted{};    // on a pin to join
        std::vector<arc> arcs{};
        // of the search under way
        double reach{};  // by a cable
        double leave{};  // to go on with a cable
        int cable_to{};
        int came_from{};
    };

    struct wired_net {
        std::vector<int> pins;  // the source first, none if there is nothing to join
        std::vector<cable_end> ends;
        std::map<int, int> place;  // node -> its end
        int open{};                // pins to join in this try
        way best;                  // to any of them
        bool stale{};
    };

    const board& b_;
    const std::vector<offered_cable>& offered_;
    const clash_table& clashes_;
    std::vector<int> contact_of_;             // per node, its pogo pair or -1
    std::vector<std::vector<int>> nodes_of_;  // per pin
    std::vector<wired_net> nets_;
    std::vector<double> price_;       // per cable
    std::vector<double> weights_;     // on the prices, to vary the tries: each starts at another place in them
    std::vector<double> head_start_;  // per pin
    std::mt19937 random_;

    // A bit per cable, those of a tile side by side from a whole word on. Only cables of one tile clash.
    std::vector<std::size_t> bit_;         // per cable
    std::vector<std::size_t> first_word_;  // per tile, and the end
    std::vector<std::size_t> row_;         // per cable, where its clashes on its tile start
    std::vector<word> clash_bits_;

    // of the current try
    greedy_routing out_;
    int shift_{};  // of the weights
    std::vector<char> joined_;  // per pin
    std::vector<int> degree_;   // cables per node
    std::vector<word> blocked_;
    std::vector<char> connector_free_;
    std::vector<char> connector_used_;
    std::vector<char> contact_used_;
    std::vector<char> crossed_;               // per connector and net
    std::vector<int> island_;                 // per tile, the same for those that connectors join
    std::vector<std::vector<int>> kept_at_;   // per node, cables
    std::vector<char> torn_;                  // per cable
    std::vector<std::pair<double, int>> queue_;

    int below(int n) { return static_cast<int>(random_() % static_cast<unsigned>(n)); }

    template <typename T>
    const T& any_of(const std::vector<T>& list) { return list[below(static_cast<int>(list.size()))]; }

    static bool holds(const std::vector<int>& list, int x) { return std::find(list.begin(), list.end(), x) != list.end(); }
    int tile_of(const cable_end& e) const { return b_.graph.nodes[e.node].face; }
    int metal(int v) const { return b_.graph.nodes[v].resource; }
    std::array<int, 2> ends(int cable) const { return {offered_[cable].cable.from, offered_[cable].cable.to}; }
    int far_end(int cable, int v) const { return offered_[cable].cable.from == v ? offered_[cable].cable.to : offered_[cable].cable.from; }
    int across(int q, int v) const { return b_.pogo_pin_nodes[q] == v ? b_.pogo_pad_nodes[q] : b_.pogo_pin_nodes[q]; }
    char& crossed(int connector, int net) { return crossed_[connector * nets_.size() + net]; }

    static bool test(const word* bits, std::size_t i) { return bits[i / word_bits] >> (i % word_bits) & 1; }
    static void set(word* bits, std::size_t i) { bits[i / word_bits] |= word{1} << (i % word_bits); }
    bool is_free(int cable) const { return !test(blocked_.data(), bit_[cable]); }

    bool clash(int i, int j) const
    {
        const int tile = offered_[i].cable.face;
        return tile == offered_[j].cable.face && test(&clash_bits_[row_[i]], bit_[j] - first_word_[tile] * word_bits);
    }

    void lay_out_clashes()
    {
        const std::size_t tiles = b_.net.faces.size();
        std::vector<std::size_t> count(tiles);
        for (const offered_cable& o : offered_) bit_.push_back(count[o.cable.face]++);
        first_word_.push_back(0);
        for (const std::size_t cables : count) first_word_.push_back(first_word_.back() + (cables + word_bits - 1) / word_bits);
        std::size_t size = 0;
        for (const offered_cable& o : offered_) {
            row_.push_back(size);
            size += first_word_[o.cable.face + 1] - first_word_[o.cable.face];
        }
        clash_bits_.resize(size);
        for (std::size_t i = 0; i < offered_.size(); ++i)
            for (const int j : clashes_.cables[i]) set(&clash_bits_[row_[i]], bit_[j]);
        for (std::size_t i = 0; i < offered_.size(); ++i) bit_[i] += first_word_[offered_[i].cable.face] * word_bits;
    }

    void add_net(int n, const std::vector<net_pin>& lost)
    {
        wired_net& net = nets_[n];
        for (const int v : b_.terminals[n].nodes) {
            const int pin = metal(v);
            nodes_of_[pin].push_back(v);
            const bool gone = std::find(lost.begin(), lost.end(), net_pin{n, pin}) != lost.end();
            if (!gone && !holds(net.pins, pin)) net.pins.push_back(pin);
        }
        if (net.pins.size() < 2) net.pins.clear();
        for (const int v : b_.terminals[n].nodes) net.ends[end_at(net, v)].wanted = holds(net.pins, metal(v));
        for (int i = 0; i < static_cast<int>(offered_.size()); ++i) {
            if (offered_[i].net != n) continue;
            const int from = end_at(net, offered_[i].cable.from);
            const int to = end_at(net, offered_[i].cable.to);
            net.ends[from].arcs.push_back({i, to});
            net.ends[to].arcs.push_back({i, from});
        }
    }

    // The place of a node's end in the net, added if it is new.
    int end_at(wired_net& net, int v) const
    {
        const auto [at, fresh] = net.place.try_emplace(v, static_cast<int>(net.ends.size()));
        const int place = at->second;
        if (!fresh) return place;
        const int q = contact_of_[v];
        net.ends.push_back({v, q});
        if (q >= 0) {
            const int other = end_at(net, across(q, v));
            net.ends[place].across = other;
        }
        return place;
    }

    void clear()
    {
        out_ = {};
        std::fill(joined_.begin(), joined_.end(), 0);
        for (wired_net& net : nets_) {
            net.open = std::max(0, static_cast<int>(net.pins.size()) - 1);
            net.stale = true;
            if (!net.pins.empty()) joined_[net.pins.front()] = 1;
        }
        degree_.assign(b_.graph.nodes.size(), 0);
        blocked_.assign(first_word_.back(), 0);
        connector_free_.clear();
        for (const int blocker : b_.connector_blocker) connector_free_.push_back(blocker < 0 ? 1 : 0);
        connector_used_.assign(b_.connectors.size(), 0);
        contact_used_.assign(b_.pogos.size(), 0);
        crossed_.assign(b_.connectors.size() * nets_.size(), 0);
        std::iota(island_.begin(), island_.end(), 0);
    }

    void keep(const greedy_routing& from)
    {
        for (const int i : from.cables)
            if (!torn_[i])
                for (const int v : ends(i)) kept_at_[v].push_back(i);
        for (int n = 0; n < static_cast<int>(nets_.size()); ++n) {
            if (nets_[n].pins.empty()) continue;
            std::vector<int> waiting{nets_[n].pins.front()};
            while (!waiting.empty()) {
                const int pin = waiting.back();
                waiting.pop_back();
                for (const int start : nodes_of_[pin])
                    for (const int first : kept_at_[start]) {
                        way w;
                        w.pin = follow(w, start, first);
                        if (w.pin < 0 || joined_[w.pin]) continue;
                        take(w, n);
                        waiting.push_back(w.pin);
                    }
            }
        }
        for (const int i : from.cables) {
            torn_[i] = 0;
            for (const int v : ends(i)) kept_at_[v].clear();
        }
    }

    // The pin that a cable leads to over any contacts, -1 if it is cut off before one.
    int follow(way& w, int v, int cable) const
    {
        while (true) {
            w.cables.push_back(cable);
            v = far_end(cable, v);
            const int q = contact_of_[v];
            if (q < 0) return metal(v);
            w.contacts.push_back(q);
            v = across(q, v);
            if (kept_at_[v].empty()) return -1;
            cable = kept_at_[v].front();
        }
    }

    bool can_cross(int q, int net)
    {
        const int c = b_.pogos[q].connector;
        if (contact_used_[q] || crossed(c, net)) return false;
        return connector_used_[c] || (connector_free_[c] && island_[b_.connectors[c].pin_face] != island_[b_.connectors[c].pad_face]);
    }

    // Whether a cable on from an end, and the contact it leads to if any, go together with the way there.
    bool fits_way(const wired_net& net, int k, int cable, const cable_end& to) const
    {
        const auto clashes_with = [&](int i, int c) { return holds(clashes_.connectors[i], c); };
        const int next = to.contact < 0 ? -1 : b_.pogos[to.contact].connector;
        const bool opens = next >= 0 && !connector_used_[next];
        if (opens && clashes_with(cable, next)) return false;
        const int beyond = opens ? island_[tile_of(net.ends[to.across])] : -1;
        for (const cable_end* e = &net.ends[k];; e = &net.ends[net.ends[e->across].came_from]) {
            if (opens && island_[tile_of(*e)] == beyond) return false;
            if (e->contact < 0) return true;
            const int before = net.ends[e->across].cable_to;
            const int c = b_.pogos[e->contact].connector;
            if (clash(cable, before) || (!connector_used_[c] && clashes_with(cable, c))) return false;
            if (opens && (clashes_with(before, next) || holds(clashes_.rivals[next], c))) return false;
        }
    }

    // The best way to any new pin of a net.
    void find_best(int n)
    {
        wired_net& net = nets_[n];
        net.stale = false;
        net.best = {};
        if (net.open == 0) return;
        const auto start_at = [&](int k, double cost) {
            if (cost >= net.ends[k].leave) return;
            net.ends[k].leave = cost;
            queue_.push_back({cost, k});
            std::push_heap(queue_.begin(), queue_.end(), std::greater<>{});
        };
        for (cable_end& e : net.ends) e.reach = e.leave = far;
        double most_ahead = 0;
        for (const int pin : net.pins)
            if (!joined_[pin]) most_ahead = std::max(most_ahead, head_start_[pin]);
        for (std::size_t k = 0; k < net.ends.size(); ++k) {
            const cable_end& e = net.ends[k];
            const int limit = b_.graph.nodes[e.node].cable_limit;
            if (e.wanted && joined_[metal(e.node)] && (limit < 0 || degree_[e.node] < limit)) start_at(static_cast<int>(k), 0);
        }
        int goal = -1;
        while (!queue_.empty()) {
            const auto [cost, k] = queue_.front();
            if (cost - most_ahead >= net.best.rank) break;
            std::pop_heap(queue_.begin(), queue_.end(), std::greater<>{});
            queue_.pop_back();
            if (cost > net.ends[k].leave) continue;
            for (const auto& [i, to] : net.ends[k].arcs) {
                cable_end& e = net.ends[to];
                const double there = cost + price_[i] * weights_[shift_ + i];
                if (there >= e.reach || there - most_ahead >= net.best.rank || !is_free(i)) continue;
                if (e.contact < 0 ? !e.wanted || joined_[metal(e.node)] : !can_cross(e.contact, n)) continue;
                if (!fits_way(net, k, i, e)) continue;
                e.reach = there;
                e.cable_to = i;
                e.came_from = k;
                if (e.contact >= 0) {
                    const bool used = connector_used_[b_.pogos[e.contact].connector];
                    start_at(e.across, there + b_.params.wPogo + (used ? 0 : b_.params.wConnector));
                    continue;
                }
                const double rank = there - head_start_[metal(e.node)];
                if (rank >= net.best.rank) continue;
                net.best.rank = rank;
                goal = to;
            }
        }
        queue_.clear();
        if (goal < 0) return;
        net.best.pin = metal(net.ends[goal].node);
        while (true) {
            net.best.cables.push_back(net.ends[goal].cable_to);
            const cable_end& from = net.ends[net.ends[goal].came_from];
            if (from.contact < 0) return;
            net.best.contacts.push_back(from.contact);
            goal = from.across;
        }
    }

    void take(const way& w, int net)
    {
        for (const int i : w.cables) {
            out_.cables.push_back(i);
            out_.cost += price_[i];
            for (const int v : ends(i)) ++degree_[v];
            const int tile = offered_[i].cable.face;
            const word* row = &clash_bits_[row_[i]];
            for (std::size_t k = first_word_[tile]; k < first_word_[tile + 1]; ++k) blocked_[k] |= *row++;
            set(blocked_.data(), bit_[i]);
            for (const int c : clashes_.connectors[i]) connector_free_[c] = 0;
        }
        for (const int q : w.contacts) {
            const int c = b_.pogos[q].connector;
            out_.pogo_use.push_back({q, net});
            out_.cost += b_.params.wPogo;
            contact_used_[q] = 1;
            crossed(c, net) = 1;
            if (connector_used_[c]) continue;
            connector_used_[c] = 1;
            out_.cost += b_.params.wConnector;
            std::replace(island_.begin(), island_.end(), int{island_[b_.connectors[c].pin_face]}, int{island_[b_.connectors[c].pad_face]});
            for (const int i : clashes_.blocked[c]) set(blocked_.data(), bit_[i]);
            for (const int d : clashes_.rivals[c]) connector_free_[d] = 0;
            // it costs the other nets less from now on
            for (wired_net& other : nets_) other.stale = true;
        }
        joined_[w.pin] = 1;
        --nets_[net].open;
        nets_[net].stale = true;
    }

    bool still_open(const way& w, int net)
    {
        return std::all_of(w.cables.begin(), w.cables.end(), [&](int i) { return is_free(i); }) &&
               std::all_of(w.contacts.begin(), w.contacts.end(), [&](int q) { return can_cross(q, net); });
    }

    // Joins one more pin. Returns whether there was a way to any.
    bool join_next()
    {
        int next = 0;
        for (int n = 0; n < static_cast<int>(nets_.size()); ++n) {
            if (nets_[n].stale || !still_open(nets_[n].best, n)) find_best(n);
            if (nets_[n].best.rank < nets_[next].best.rank) next = n;
        }
        if (nets_.empty()) return false;
        const way best = nets_[next].best;
        if (best.cables.empty()) return false;
        take(best, next);
        return true;
    }
};

}  // namespace

greedy_routing route_greedily(const board& b, const std::vector<offered_cable>& offered, const clash_table& clashes,
                              const std::vector<net_pin>& lost, int runs, const greedy_routing& from)
{
    const auto score = [](const greedy_routing& r) { return left_out_price * static_cast<double>(r.skipped.size()) + r.cost; };
    greedy_router router{b, offered, clashes, lost};
    std::optional<greedy_routing> best;
    for (int run = 0; run <= runs; ++run) {
        router.restart(static_cast<unsigned>(run + 1));
        greedy_routing now = router.rebuild(run == runs && best ? *best : from);
        if (!best || score(now) < score(*best)) best = now;
        for (int k = 0; k < tries_per_run; ++k) {
            const double heat = first_heat * (1 - static_cast<double>(k) / tries_per_run);
            router.tear(now);
            greedy_routing r = router.rebuild(now);
            if (score(r) > score(now) + heat * router.roll()) continue;
            now = std::move(r);
            if (score(now) < score(*best)) best = now;
        }
    }
    return *best;
}

}  // namespace chitos
