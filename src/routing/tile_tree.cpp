#include "routing/tile_tree.hpp"

#include <algorithm>
#include <numeric>
#include <set>

namespace chitos {

std::vector<std::string> tile_tree_errors(const board& b, const std::vector<net_route>& routes)
{
    std::set<int> used;
    for (const net_route& r : routes)
        for (const int e : r.edges)
            if (b.graph.edges[e].kind == edge_kind::pogo) used.insert(b.graph.edges[e].group);

    std::vector<std::string> out;
    std::vector<int> tree(b.net.faces.size());  // per tile, the number of the tree it is in
    std::iota(tree.begin(), tree.end(), 0);
    for (const int c : used) {
        const pogo_connector& con = b.connectors[c];
        const int kept = tree[con.pin_face];
        const int joined = tree[con.pad_face];
        if (kept == joined)
            out.push_back("connector " + std::to_string(c) + " closes a loop: tiles " + std::to_string(con.pin_face) + " and " +
                          std::to_string(con.pad_face) + " are joined without it");
        std::replace(tree.begin(), tree.end(), joined, kept);
    }
    for (const terminal_set& t : b.terminals) {
        std::set<int> tiles;
        for (const int v : t.nodes) tiles.insert(b.graph.nodes[v].face);
        if (tiles.size() < 2) continue;
        const int first = b.graph.nodes[t.nodes.front()].face;
        for (const int tile : tiles)
            if (tree[tile] != tree[first])
                out.push_back(t.net + ": no connectors join tile " + std::to_string(tile) + " to tile " + std::to_string(first));
    }
    return out;
}

}  // namespace chitos
