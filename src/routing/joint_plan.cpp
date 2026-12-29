#include "routing/joint_plan.hpp"

#include <algorithm>
#include <functional>
#include <map>
#include <numeric>
#include <optional>
#include <set>

namespace chitos {

namespace {

constexpr int searches = 16;             // each takes the joints in another order
constexpr int most_steps = 10000;        // of each search
constexpr std::size_t most_found = 100;  // by each search

class planner {
public:
    planner(const board& b, const std::vector<std::vector<int>>& rivals, const std::vector<net_pin>& lost) : b_{b}, rivals_{rivals}
    {
        for (int c = 0; c < static_cast<int>(b.connectors.size()); ++c)
            if (b.connector_blocker[c] < 0) at_joint_[b.connectors[c].seam].push_back(c);
        for (const auto& [joint, _] : at_joint_) joints_.push_back(joint);
        const std::size_t tiles = b.net.faces.size();
        for (int i = 0; i < static_cast<int>(b.terminals.size()); ++i) {
            std::vector<int> pins(tiles, 0);
            std::vector<int> most(tiles, 2);
            std::map<int, std::pair<int, int>> limit;  // per pin, its tile and the cables it takes, -1 for any number
            for (const int v : b.terminals[i].nodes) {
                const node& n = b.graph.nodes[v];
                if (std::find(lost.begin(), lost.end(), net_pin{i, n.resource}) != lost.end()) continue;
                const auto [it, fresh] = limit.try_emplace(n.resource, n.face, 0);
                int& takes = it->second.second;
                takes = n.cable_limit < 0 || takes < 0 ? -1 : takes + n.cable_limit;
            }
            if (limit.size() < 2) continue;
            for (const auto& [_, pin] : limit) {
                ++pins[pin.first];
                most[pin.first] += pin.second < 0 ? static_cast<int>(tiles) : pin.second - 2;
            }
            nets_.push_back({pins, most});
        }
    }

    std::map<int, std::vector<std::vector<int>>> run(std::mt19937& random)
    {
        std::vector<int> island(b_.net.faces.size());
        std::iota(island.begin(), island.end(), 0);
        for (int k = 0; k < searches; ++k) {
            std::shuffle(joints_.begin(), joints_.end(), random);
            steps_ = 0;
            wanted_ = found_.size() + most_found;
            grow(0, island);
        }
        std::map<int, std::vector<std::vector<int>>> plans;
        for (const auto& [joints, crossings] : found_) plans[crossings].push_back({joints.begin(), joints.end()});
        for (auto& [_, alike] : plans) std::shuffle(alike.begin(), alike.end(), random);
        return plans;
    }

private:
    struct wired_net {
        std::vector<int> pins;  // per tile
        std::vector<int> most;  // joints it can cross at a tile
    };

    const board& b_;
    const std::vector<std::vector<int>>& rivals_;
    std::map<int, std::vector<int>> at_joint_;  // connectors
    std::vector<int> joints_;
    std::vector<wired_net> nets_;
    std::vector<int> chosen_;
    std::map<std::set<int>, int> found_;  // with the nets that cross their joints, counted per joint
    std::size_t wanted_{};
    int steps_{};

    std::pair<int, int> tiles(int joint) const
    {
        const pogo_connector& c = b_.connectors[at_joint_.at(joint).front()];
        return {c.pin_face, c.pad_face};
    }

    void grow(std::size_t next, const std::vector<int>& island)
    {
        if (++steps_ > most_steps || found_.size() >= wanted_) return;
        const std::size_t want = b_.net.faces.size() - 1;
        if (chosen_.size() == want) {
            const std::optional<int> crossings = count_crossings();
            if (crossings && connectors_fit(0, {})) found_.insert({{chosen_.begin(), chosen_.end()}, *crossings});
            return;
        }
        if (joints_.size() - next < want - chosen_.size()) return;
        const auto [x, y] = tiles(joints_[next]);
        if (island[x] != island[y]) {
            std::vector<int> joined = island;
            std::replace(joined.begin(), joined.end(), island[x], island[y]);
            chosen_.push_back(joints_[next]);
            grow(next + 1, joined);
            chosen_.pop_back();
        }
        grow(next + 1, island);
    }

    // A net crosses the joints that have pins of it on both sides. Nothing if one cannot follow the plan.
    std::optional<int> count_crossings() const
    {
        std::vector<std::vector<int>> next(b_.net.faces.size());
        for (const int j : chosen_) {
            const auto [x, y] = tiles(j);
            next[x].push_back(y);
            next[y].push_back(x);
        }
        int crossings = 0;
        for (const wired_net& n : nets_) {
            std::vector<int> crossed(next.size(), 0);
            const int all = std::accumulate(n.pins.begin(), n.pins.end(), 0);
            const std::function<int(int, int)> below = [&](int tile, int from) {
                int pins = n.pins[tile];
                for (const int t : next[tile]) {
                    if (t == from) continue;
                    const int there = below(t, tile);
                    if (there > 0 && there < all) {
                        ++crossed[tile];
                        ++crossed[t];
                        ++crossings;
                    }
                    pins += there;
                }
                return pins;
            };
            below(0, -1);
            for (std::size_t t = 0; t < crossed.size(); ++t)
                if (crossed[t] > n.most[t]) return std::nullopt;
        }
        return crossings;
    }

    bool connectors_fit(std::size_t k, std::vector<int> used) const
    {
        if (k == chosen_.size()) return true;
        for (const int c : at_joint_.at(chosen_[k])) {
            const auto& foes = rivals_[c];
            if (std::any_of(used.begin(), used.end(), [&](int u) { return std::find(foes.begin(), foes.end(), u) != foes.end(); })) continue;
            used.push_back(c);
            if (connectors_fit(k + 1, used)) return true;
            used.pop_back();
        }
        return false;
    }
};

}  // namespace

std::map<int, std::vector<std::vector<int>>> joint_plans(const board& b, const std::vector<std::vector<int>>& rivals, const std::vector<net_pin>& lost,
                                                         std::mt19937& random)
{
    return planner{b, rivals, lost}.run(random);
}

}  // namespace chitos
