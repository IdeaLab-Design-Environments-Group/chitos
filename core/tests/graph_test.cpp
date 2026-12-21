#include <gtest/gtest.h>

#include "chitos/graph.hpp"

namespace {

// Holes and pogo pins both lock a cable, each by its own crossing edge.
TEST(ThroughEdges, PogoEndsAreLockedByTheirPogoEdge)
{
    chitos::routing_graph g;
    g.nodes.resize(4);
    g.nodes[2].kind = g.nodes[3].kind = chitos::node_kind::pogo_end;
    g.edges.push_back(chitos::edge{0, 1, chitos::edge_kind::through, chitos::layer_side::none, 0});
    g.edges.push_back(chitos::edge{2, 3, chitos::edge_kind::pogo, chitos::layer_side::none, 0});
    g.edges.push_back(chitos::edge{1, 2, chitos::edge_kind::run, chitos::layer_side::bottom, 3});
    EXPECT_EQ(chitos::through_edges(g), (std::vector<int>{0, 0, 1, 1}));
}

// A pad reached from underneath, through the tile, has room for one cable only.
TEST(CableLimit, PadReachedFromUnderneathTakesOneCable)
{
    const chitos::params p;
    chitos::node n;
    n.kind = chitos::node_kind::battery_pad;
    n.side = chitos::layer_side::top;
    EXPECT_EQ(chitos::cable_limit(n, p), p.batteryPadCables);
    n.side = chitos::layer_side::bottom;
    EXPECT_EQ(chitos::cable_limit(n, p), 1);
    n.kind = chitos::node_kind::led_pad;
    n.side = chitos::layer_side::top;
    EXPECT_EQ(chitos::cable_limit(n, p), p.ledPadCables);
    n.kind = chitos::node_kind::hole;
    EXPECT_EQ(chitos::cable_limit(n, p), -1);
}

}  // namespace
