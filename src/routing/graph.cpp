#include "routing/graph.hpp"

namespace chitos {

std::vector<int> through_edges(const routing_graph& g)
{
    std::vector<int> out(g.nodes.size(), -1);
    for (int i = 0; i < static_cast<int>(g.edges.size()); ++i) {
        const edge& e = g.edges[i];
        if (e.kind != edge_kind::through && e.kind != edge_kind::pogo) continue;
        for (const int v : {e.a, e.b})
            if (e.kind == edge_kind::through || g.nodes[v].kind == node_kind::pogo_end) out[v] = i;
    }
    return out;
}

}  // namespace chitos
