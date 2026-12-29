#include <gtest/gtest.h>

#include <algorithm>
#include <set>
#include <string>
#include <vector>

#include "routing/tile_tree.hpp"
#include "fixtures/designs.hpp"

namespace {

using lines = std::vector<std::string>;

// The tetrahedron with contacts put to use by hand: every two of its tiles meet at one joint.
class TileTreeTest : public ::testing::Test {
protected:
    chitos::board b = chitos::testing::design_board("tetra");

    int between(int s, int t) const
    {
        for (std::size_t c = 0; c < b.connectors.size(); ++c)
            if (std::set<int>{b.connectors[c].pin_face, b.connectors[c].pad_face} == std::set<int>{s, t})
                return static_cast<int>(c);
        throw std::out_of_range{"no connector"};
    }

    // Each net crosses at the first contact of each of its connectors.
    std::vector<chitos::net_route> crossing(const std::vector<std::vector<int>>& connectors_of_net) const
    {
        std::vector<chitos::net_route> routes;
        for (std::size_t n = 0; n < b.terminals.size(); ++n) {
            routes.push_back({b.terminals[n].net, {}});
            if (n < connectors_of_net.size())
                for (const int c : connectors_of_net[n]) routes.back().edges.push_back(b.connectors[c].pairs.front());
        }
        return routes;
    }
};

TEST_F(TileTreeTest, ChainAndStarAreTrees)
{
    EXPECT_EQ(chitos::tile_tree_errors(b, crossing({{between(0, 1), between(1, 2), between(2, 3)}})), lines{});
    EXPECT_EQ(chitos::tile_tree_errors(b, crossing({{between(0, 1), between(0, 2), between(0, 3)}})), lines{});
}

// Each net is a tree on its own, but together they go round tiles 0, 1 and 2.
TEST_F(TileTreeTest, LoopOfDifferentNetsIsCaught)
{
    const auto routes = crossing({{between(0, 1), between(1, 2), between(0, 3)}, {between(0, 2), between(0, 1), between(0, 3)}});
    const auto errors = chitos::tile_tree_errors(b, routes);
    ASSERT_EQ(errors.size(), 1u);
    EXPECT_NE(errors[0].find("closes a loop"), std::string::npos) << errors[0];
}

TEST_F(TileTreeTest, TwoConnectorsBetweenTheSameTilesAreALoop)
{
    auto routes = crossing({{between(0, 1), between(0, 2), between(0, 3)}});
    const chitos::pogo_connector twin = b.connectors[between(0, 1)];
    routes[1].edges.push_back(twin.pairs.back());
    b.graph.edges[twin.pairs.back()].group = static_cast<int>(b.connectors.size());
    b.connectors.push_back(twin);
    const auto errors = chitos::tile_tree_errors(b, routes);
    ASSERT_EQ(errors.size(), 1u);
    EXPECT_NE(errors[0].find("closes a loop"), std::string::npos) << errors[0];
}

TEST_F(TileTreeTest, TileLeftOutIsCaught)
{
    const auto errors = chitos::tile_tree_errors(b, crossing({{between(0, 1), between(1, 2)}}));
    ASSERT_EQ(errors.size(), b.terminals.size());
    for (std::size_t n = 0; n < errors.size(); ++n)
        EXPECT_EQ(errors[n], b.terminals[n].net + ": no connectors join tile 3 to tile 0");
}

}  // namespace
