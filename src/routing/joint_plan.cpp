#include "routing/joint_plan.hpp"

#include <algorithm>
#include <functional>
#include <map>
#include <numeric>
#include <set>

namespace chitos {

namespace {

constexpr int most_steps = 200000;  // of the search for them

class planner {
public:
    planner(const board& b, const std::vector<std::vector<int>>& rivals, const std::vector<net_pin>& lost, std::mt19937& random) : b_{b}, rivals_{rivals}
    {
        for (int c = 0; c < static_cast<int>(b.connectors.size()); ++c)
            if (b.connector_blocker[c] < 0) at_joint_[b.connectors[c].seam].push_back(c);
        for (const auto& [joint, _] : at_joint_) joints_.push_back(joint);
        std::shuffle(joints_.begin(), joints_.end(), random);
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

    std::vector<std::vector<int>> run(int most)
    {
        most_ = most;
        std::vector<int> island(b_.net.faces.size());
        std::iota(island.begin(), island.end(), 0);
        grow(0, island);
        return std::move(found_);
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
    std::vector<std::vector<int>> found_;
    int most_{};
    int steps_{};

    std::pair<int, int> tiles(int joint) const
    {
        const pogo_connector& c = b_.connectors[at_joint_.at(joint).front()];
        return {c.pin_face, c.pad_face};
    }

    void grow(std::size_t next, const std::vector<int>& island)
    {
        if (++steps_ > most_steps || static_cast<int>(found_.size()) >= most_) return;
        const std::size_t want = b_.net.faces.size() - 1;
        if (chosen_.size() == want) {
            if (nets_fit() && connectors_fit(0, {})) found_.push_back(chosen_);
            return;
        }
        if (joints_.size() - next < want - chosen_.size()) return;
        const auto [x, y] = tiles(joints_[next]);
        if (island[x] != island[y]) {
            std::vector<int> joined = island;
            std::replace(joined.begin(), joined.end(), island[x], island[y]);
            chosen_.push_back(joints_[next]);
            if (nets_everywhere_fit()) grow(next + 1, joined);
            chosen_.pop_back();
        }
        grow(next + 1, island);
    }

    // The nets with a pin on every tile cross every joint.
    bool nets_everywhere_fit() const
    {
        std::vector<int> crossed(b_.net.faces.size(), 0);
        for (const int j : chosen_) {
            const auto [x, y] = tiles(j);
            ++crossed[x];
            ++crossed[y];
        }
        return std::all_of(nets_.begin(), nets_.end(), [&](const wired_net& n) {
            if (std::count(n.pins.begin(), n.pins.end(), 0) > 0) return true;
            for (std::size_t t = 0; t < crossed.size(); ++t)
                if (crossed[t] > n.most[t]) return false;
            return true;
        });
    }

    // A net crosses the joints that have pins of it on both sides.
    bool nets_fit() const
    {
        std::vector<std::vector<int>> next(b_.net.faces.size());
        for (const int j : chosen_) {
            const auto [x, y] = tiles(j);
            next[x].push_back(y);
            next[y].push_back(x);
        }
        return std::all_of(nets_.begin(), nets_.end(), [&](const wired_net& n) {
            const int all = std::accumulate(n.pins.begin(), n.pins.end(), 0);
            std::vector<int> crossed(next.size(), 0);
            const std::function<int(int, int)> below = [&](int tile, int from) {
                int pins = n.pins[tile];
                for (const int t : next[tile]) {
                    if (t == from) continue;
                    const int there = below(t, tile);
                    if (there > 0 && there < all) {
                        ++crossed[tile];
                        ++crossed[t];
                    }
                    pins += there;
                }
                return pins;
            };
            below(0, -1);
            for (std::size_t t = 0; t < crossed.size(); ++t)
                if (crossed[t] > n.most[t]) return false;
            return true;
        });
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

std::vector<std::vector<int>> joint_plans(const board& b, const std::vector<std::vector<int>>& rivals, const std::vector<net_pin>& lost, int most,
                                          std::mt19937& random)
{
    return planner{b, rivals, lost, random}.run(most);
}

}  // namespace chitos
