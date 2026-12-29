#include "routing/greedy.hpp"

#include <algorithm>
#include <array>
#include <limits>
#include <map>
#include <numeric>
#include <optional>
#include <queue>
#include <random>
#include <set>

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
constexpr int tries_per_run = 1000;
constexpr int ways_to_tear = 4;       // the rest: a tile, a pin's tile, what is in the way of 2 or of 3 of its cables
constexpr double far = std::numeric_limits<double>::infinity();

bool holds(const std::vector<int>& list, int x) { return std::find(list.begin(), list.end(), x) != list.end(); }

class greedy_router {
public:
    greedy_router(const board& b, const std::vector<offered_cable>& offered, const clash_table& clashes, const std::vector<net_pin>& lost,
                  unsigned seed)
        : b_{b},
          offered_{offered},
          clashes_{clashes},
          at_(b.graph.nodes.size()),
          contact_of_(b.graph.nodes.size(), -1),
          weight_(offered.size(), 1.0),
          random_{seed}
    {
        for (int i = 0; i < static_cast<int>(offered.size()); ++i)
            for (const int v : ends(i)) at_[v].push_back(i);
        for (int q = 0; q < static_cast<int>(b.pogos.size()); ++q) contact_of_[b.pogo_pin_nodes[q]] = contact_of_[b.pogo_pad_nodes[q]] = q;
        for (int n = 0; n < static_cast<int>(b.terminals.size()); ++n) {
            std::vector<int> pins;
            for (const int v : b.terminals[n].nodes) {
                nodes_of_[metal(v)].push_back(v);
                const bool gone = std::find(lost.begin(), lost.end(), net_pin{n, metal(v)}) != lost.end();
                if (!gone && !holds(pins, metal(v))) pins.push_back(metal(v));
            }
            if (pins.size() < 2) pins.clear();
            pins_.push_back(std::move(pins));
        }
    }

    // Fills up what still hangs together of a routing once the torn cables are out of it.
    greedy_routing rebuild(const greedy_routing& from, const std::set<int>& torn)
    {
        clear();
        keep(from, torn);
        for (double& w : weight_) w = 1 + noise * roll();
        while (join_next()) {
        }
        for (int n = 0; n < static_cast<int>(pins_.size()); ++n)
            for (const int pin : pins_[n]) {
                const bool left_out = !joined_.count(pin);
                double& head_start = head_start_[pin];
                head_start = forgiven * head_start + (left_out ? blame : 0);
                if (left_out) out_.skipped.push_back({n, pin});
            }
        return out_;
    }

    // Cables to take out of a routing for another try.
    std::set<int> tear(const greedy_routing& r)
    {
        std::set<int> torn;
        const auto clear_tile = [&](int tile) {
            for (const int i : r.cables)
                if (offered_[i].cable.face == tile) torn.insert(i);
        };
        if (!r.pogo_use.empty() && roll() < joint_share) {
            const pogo_connector& c = b_.connectors[b_.pogos[any_of(r.pogo_use).first].connector];
            clear_tile(c.pin_face);
            clear_tile(c.pad_face);
            return torn;
        }
        const int way = below(ways_to_tear);
        if (r.skipped.empty() || way == 0) {
            clear_tile(below(static_cast<int>(b_.net.faces.size())));
            return torn;
        }
        const int pin = any_of(r.skipped).pin;
        const int v = any_of(nodes_of_.at(pin));
        head_start_[pin] += wanted_now;
        if (way == 1 || at_[v].empty()) {
            clear_tile(b_.graph.nodes[v].face);
            return torn;
        }
        for (int k = 0; k < way; ++k) {
            const std::vector<int>& foes = clashes_.cables[any_of(at_[v])];
            for (const int i : r.cables)
                if (holds(foes, i)) torn.insert(i);
        }
        return torn;
    }

    // From 0 to 1.
    double roll() { return static_cast<double>(below(steps)) / steps; }

private:
    static constexpr int steps = 10000;

    // From a joined pin to a new one: cables, and the contacts between them.
    struct way {
        std::vector<int> cables;
        std::vector<int> contacts;
        int net{};
        int pin{};
        double rank{far};
    };

    const board& b_;
    const std::vector<offered_cable>& offered_;
    const clash_table& clashes_;
    std::vector<std::vector<int>> at_;          // per node, the offered cables that end there
    std::vector<int> contact_of_;               // per node, its pogo pair or -1
    std::map<int, std::vector<int>> nodes_of_;  // per pin
    std::vector<std::vector<int>> pins_;        // per net, the source first
    std::map<int, double> head_start_;          // per pin
    std::vector<double> weight_;                // on each cable's price, to vary the tries
    std::mt19937 random_;

    // of the current try
    greedy_routing out_;
    std::set<int> joined_;     // pins
    std::vector<int> degree_;  // cables per node
    std::vector<char> cable_free_;
    std::vector<char> connector_free_;
    std::vector<char> connector_used_;
    std::vector<char> contact_used_;
    std::set<std::pair<int, int>> crossed_;  // (connector, net)
    std::vector<int> island_;                // per tile, another one that connectors join it to, or itself

    int below(int n) { return static_cast<int>(random_() % static_cast<unsigned>(n)); }

    template <typename T>
    const T& any_of(const std::vector<T>& list) { return list[below(static_cast<int>(list.size()))]; }

    int metal(int v) const { return b_.graph.nodes[v].resource; }
    std::array<int, 2> ends(int cable) const { return {offered_[cable].cable.from, offered_[cable].cable.to}; }
    int far_end(int cable, int v) const { return offered_[cable].cable.from == v ? offered_[cable].cable.to : offered_[cable].cable.from; }
    int across(int q, int v) const { return b_.pogo_pin_nodes[q] == v ? b_.pogo_pad_nodes[q] : b_.pogo_pin_nodes[q]; }

    static int root(const std::vector<int>& island, int tile)
    {
        while (island[tile] != tile) tile = island[tile];
        return tile;
    }

    double price(int cable) const
    {
        const cable_candidate& c = offered_[cable].cable;
        return b_.params.wLen * c.length + b_.params.wHole * static_cast<double>(c.holes.size());
    }

    void clear()
    {
        out_ = {};
        joined_.clear();
        for (const std::vector<int>& pins : pins_)
            if (!pins.empty()) joined_.insert(pins.front());
        degree_.assign(b_.graph.nodes.size(), 0);
        cable_free_.assign(offered_.size(), 1);
        connector_free_.clear();
        for (const int blocker : b_.connector_blocker) connector_free_.push_back(blocker < 0 ? 1 : 0);
        connector_used_.assign(b_.connectors.size(), 0);
        contact_used_.assign(b_.pogos.size(), 0);
        crossed_.clear();
        island_.resize(b_.net.faces.size());
        std::iota(island_.begin(), island_.end(), 0);
    }

    void keep(const greedy_routing& from, const std::set<int>& torn)
    {
        std::map<int, std::vector<int>> cables_at;
        for (const int i : from.cables)
            if (!torn.count(i))
                for (const int v : ends(i)) cables_at[v].push_back(i);
        for (int n = 0; n < static_cast<int>(pins_.size()); ++n) {
            if (pins_[n].empty()) continue;
            std::vector<int> waiting{pins_[n].front()};
            while (!waiting.empty()) {
                const int pin = waiting.back();
                waiting.pop_back();
                for (const int start : nodes_of_.at(pin))
                    for (const int first : cables_at[start]) {
                        way w;
                        w.net = n;
                        w.pin = follow(w, start, first, cables_at);
                        if (w.pin < 0 || joined_.count(w.pin)) continue;
                        take(w);
                        waiting.push_back(w.pin);
                    }
            }
        }
    }

    // The pin that a cable leads to over any contacts, -1 if it is cut off before one.
    int follow(way& w, int v, int cable, std::map<int, std::vector<int>>& cables_at) const
    {
        while (true) {
            w.cables.push_back(cable);
            v = far_end(cable, v);
            const int q = contact_of_[v];
            if (q < 0) return metal(v);
            w.contacts.push_back(q);
            v = across(q, v);
            if (cables_at[v].empty()) return -1;
            cable = cables_at[v].front();
        }
    }

    bool can_cross(int q, int net) const
    {
        const int c = b_.pogos[q].connector;
        if (contact_used_[q] || crossed_.count({c, net})) return false;
        if (connector_used_[c]) return true;
        return connector_free_[c] && root(island_, b_.connectors[c].pin_face) != root(island_, b_.connectors[c].pad_face);
    }

    // The best way to any new pin of a net, without the barred cables.
    way find(int net, const std::set<int>& barred) const
    {
        std::vector<double> reach(at_.size(), far);  // by a cable
        std::vector<int> cable_to(at_.size(), -1);
        std::vector<double> leave(at_.size(), far);  // to go on with a cable
        using entry = std::pair<double, int>;
        std::priority_queue<entry, std::vector<entry>, std::greater<>> queue;
        const auto start_at = [&](int v, double cost) {
            if (cost >= leave[v]) return;
            leave[v] = cost;
            queue.push({cost, v});
        };
        for (const int pin : pins_[net])
            if (joined_.count(pin))
                for (const int v : nodes_of_.at(pin))
                    if (b_.graph.nodes[v].cable_limit < 0 || degree_[v] < b_.graph.nodes[v].cable_limit) start_at(v, 0);
        way best;
        int goal = -1;
        while (!queue.empty()) {
            const auto [cost, v] = queue.top();
            queue.pop();
            if (cost > leave[v]) continue;
            for (const int i : at_[v]) {
                if (offered_[i].net != net || !cable_free_[i] || barred.count(i)) continue;
                const int w = far_end(i, v);
                const double there = cost + price(i) * weight_[i];
                if (there >= reach[w]) continue;
                const int q = contact_of_[w];
                if (q < 0 ? joined_.count(metal(w)) || !holds(pins_[net], metal(w)) : !can_cross(q, net)) continue;
                reach[w] = there;
                cable_to[w] = i;
                if (q >= 0) {
                    start_at(across(q, w), there + b_.params.wPogo + (connector_used_[b_.pogos[q].connector] ? 0 : b_.params.wConnector));
                    continue;
                }
                const auto it = head_start_.find(metal(w));
                const double rank = there - (it == head_start_.end() ? 0 : it->second);
                if (rank >= best.rank) continue;
                best.rank = rank;
                goal = w;
            }
        }
        if (goal < 0) return best;
        best.net = net;
        best.pin = metal(goal);
        for (int w = goal;;) {
            best.cables.push_back(cable_to[w]);
            const int v = far_end(cable_to[w], w);
            const int q = contact_of_[v];
            if (q < 0) return best;
            best.contacts.push_back(q);
            w = across(q, v);
        }
    }

    // A cable of the way that something else on it rules out, -1 if none.
    int trouble(const way& w) const
    {
        std::vector<int> island = island_;
        for (const int q : w.contacts) {
            const int c = b_.pogos[q].connector;
            if (connector_used_[c]) continue;
            for (const int other : w.contacts)
                if (holds(clashes_.rivals[c], b_.pogos[other].connector)) return w.cables.front();
            for (const int i : w.cables)
                if (holds(clashes_.connectors[i], c)) return i;
            const int x = root(island, b_.connectors[c].pin_face);
            const int y = root(island, b_.connectors[c].pad_face);
            if (x == y) return w.cables.front();
            island[x] = y;
        }
        for (std::size_t i = 0; i < w.cables.size(); ++i)
            for (std::size_t j = 0; j < i; ++j)
                if (holds(clashes_.cables[w.cables[i]], w.cables[j])) return w.cables[i];
        return -1;
    }

    void take(const way& w)
    {
        for (const int i : w.cables) {
            out_.cables.push_back(i);
            out_.cost += price(i);
            cable_free_[i] = 0;
            for (const int v : ends(i)) ++degree_[v];
            for (const int j : clashes_.cables[i]) cable_free_[j] = 0;
            for (const int c : clashes_.connectors[i]) connector_free_[c] = 0;
        }
        for (const int q : w.contacts) {
            const int c = b_.pogos[q].connector;
            out_.pogo_use.push_back({q, w.net});
            out_.cost += b_.params.wPogo;
            contact_used_[q] = 1;
            crossed_.insert({c, w.net});
            if (connector_used_[c]) continue;
            connector_used_[c] = 1;
            out_.cost += b_.params.wConnector;
            island_[root(island_, b_.connectors[c].pin_face)] = root(island_, b_.connectors[c].pad_face);
            for (const int i : clashes_.blocked[c]) cable_free_[i] = 0;
            for (const int d : clashes_.rivals[c]) connector_free_[d] = 0;
        }
        joined_.insert(w.pin);
    }

    // Joins one more pin. Returns whether there was a way to any.
    bool join_next()
    {
        std::vector<std::set<int>> barred(pins_.size());
        while (true) {
            way best;
            for (int n = 0; n < static_cast<int>(pins_.size()); ++n) {
                if (pins_[n].empty()) continue;
                way w = find(n, barred[n]);
                if (w.rank < best.rank) best = std::move(w);
            }
            if (best.cables.empty()) return false;
            const int bad = trouble(best);
            if (bad < 0) {
                take(best);
                return true;
            }
            barred[best.net].insert(bad);
        }
    }
};

}  // namespace

greedy_routing route_greedily(const board& b, const std::vector<offered_cable>& offered, const clash_table& clashes,
                              const std::vector<net_pin>& lost, int runs, const greedy_routing& from)
{
    const auto score = [](const greedy_routing& r) { return left_out_price * static_cast<double>(r.skipped.size()) + r.cost; };
    std::optional<greedy_routing> best;
    for (int run = 0; run <= runs; ++run) {
        greedy_router router{b, offered, clashes, lost, static_cast<unsigned>(run + 1)};
        greedy_routing now = router.rebuild(run == runs && best ? *best : from, {});
        if (!best || score(now) < score(*best)) best = now;
        for (int k = 0; k < tries_per_run; ++k) {
            const double heat = first_heat * (1 - static_cast<double>(k) / tries_per_run);
            greedy_routing r = router.rebuild(now, router.tear(now));
            if (score(r) > score(now) + heat * router.roll()) continue;
            now = std::move(r);
            if (score(now) < score(*best)) best = now;
        }
    }
    return *best;
}

}  // namespace chitos
