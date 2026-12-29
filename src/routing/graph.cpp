#include "routing/graph.hpp"

namespace chitos {

std::vector<int> through_edges(const routing_graph& g)
{
    std::vector<int> out(g.nodes.size(), -1);
    for (int i = 0; i < static_cast<int>(g.edges.size()); ++i)
        if (g.edges[i].kind == edge_kind::through) {
            out[g.edges[i].a] = i;
            out[g.edges[i].b] = i;
        } else if (g.edges[i].kind == edge_kind::pogo) {
            for (const int v : {g.edges[i].a, g.edges[i].b})
                if (g.nodes[v].kind == node_kind::pogo_end) out[v] = i;
        }
    return out;
}

}  // namespace chitos
