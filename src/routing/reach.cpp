#include "routing/reach.hpp"

#include <algorithm>
#include <map>
#include <numeric>
#include <set>

namespace chitos {

namespace {

// Names joined as "a, b and c".
std::string listed(const std::vector<std::string>& names)
{
    std::string out;
    for (std::size_t i = 0; i < names.size(); ++i) {
        if (i > 0) out += i + 1 == names.size() ? " and " : ", ";
        out += names[i];
    }
    return out;
}

// Why nothing gets off a tile, or an empty string if a connector stands on it.
std::string stuck_on(const board& b, int face)
{
    std::set<std::string> blockers;
    for (std::size_t c = 0; c < b.connectors.size(); ++c) {
        if (b.connectors[c].pin_face != face && b.connectors[c].pad_face != face) continue;
        if (b.connector_blocker[c] < 0) return "";
        blockers.insert(b.parts[b.connector_blocker[c]].id);
    }
    if (blockers.empty()) return "no connector fits any joint of tile " + std::to_string(face);
    return listed({blockers.begin(), blockers.end()}) + " stands where the connectors of tile " + std::to_string(face) +
           " would go";
}

}  // namespace

std::string pin_label(const board& b, const net_pin& pin)
{
    for (const int v : b.terminals[pin.net].nodes)
        if (b.graph.nodes[v].resource == pin.pin) return b.graph.nodes[v].label;
    return "pin " + std::to_string(pin.pin);
}

reach_report check_reach(const board& b, const std::vector<offered_cable>& offered)
{
    reach_report out;
    for (int n = 0; n < static_cast<int>(b.terminals.size()); ++n) {
        if (pin_count(b, b.terminals[n]) < 2) continue;
        std::vector<int> root(b.graph.resource_count);
        std::iota(root.begin(), root.end(), 0);
        const auto find = [&](int r) {
            while (root[r] != r) r = root[r] = root[root[r]];
            return r;
        };
        const auto at = [&](int v) { return b.graph.nodes[v].resource; };
        std::set<int> cabled;  // pins and pogo ends some cable reaches
        for (const offered_cable& c : offered)
            if (c.net == n) {
                root[find(at(c.cable.from))] = find(at(c.cable.to));
                cabled.insert({at(c.cable.from), at(c.cable.to)});
            }
        for (std::size_t q = 0; q < b.pogos.size(); ++q) {
            const int pin = at(b.pogo_pin_nodes[q]);
            const int pad = at(b.pogo_pad_nodes[q]);
            if (b.connector_blocker[b.pogos[q].connector] < 0 && cabled.count(pin) && cabled.count(pad)) root[find(pin)] = find(pad);
        }

        std::map<int, std::vector<int>> islands;  // root -> a node per pin
        std::set<int> seen;
        for (const int v : b.terminals[n].nodes)
            if (seen.insert(at(v)).second) islands[find(at(v))].push_back(v);
        if (islands.size() < 2) continue;
        const auto most = [](const auto& x, const auto& y) { return x.second.size() < y.second.size(); };
        const int main_root = std::max_element(islands.begin(), islands.end(), most)->first;
        for (const auto& [r, nodes] : islands) {
            if (r == main_root) continue;
            std::vector<std::string> names;
            std::set<int> tiles;
            for (const int v : nodes) {
                out.lost.push_back({n, at(v)});
                names.push_back(b.graph.nodes[v].label);
                tiles.insert(b.graph.nodes[v].face);
            }
            const std::string who = b.terminals[n].net + ": " + listed(names);
            const int tile = b.graph.nodes[nodes.front()].face;
            const std::string where = "tile " + std::to_string(tile);
            std::string why = tiles.size() == 1 ? stuck_on(b, tile) : "";
            const bool alone = std::none_of(b.terminals[n].nodes.begin(), b.terminals[n].nodes.end(), [&](int v) {
                return b.graph.nodes[v].face == tile && at(v) != at(nodes.front());
            });
            // with neither a pad nor a connector to go to, a pad is not boxed in
            if (nodes.size() == 1 && !cabled.count(at(nodes.front())) && (why.empty() || !alone)) {
                out.messages.push_back(who + " is boxed in on " + where + ": no cable can get to it past the parts and the tile's edge");
                continue;
            }
            if (why.empty() && tiles.size() > 1) why = "no connector joins their tiles to the others";
            if (why.empty()) why = "no cable gets from there to a connector of " + where;
            out.messages.push_back(who + " cannot be joined to the rest of the net: " + why);
        }
    }
    return out;
}

}  // namespace chitos
