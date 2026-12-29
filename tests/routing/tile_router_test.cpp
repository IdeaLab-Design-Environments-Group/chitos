#include <gtest/gtest.h>

#include <algorithm>
#include <string>
#include <vector>

#include "routing/solve.hpp"
#include "routing/tile_router.hpp"
#include "fixtures/designs.hpp"

namespace {

chitos::verification checked(const chitos::board& b, const chitos::tiled_routing& r)
{
    chitos::selection s;
    for (const chitos::offered_cable& c : r.cables) {
        s.cables.push_back(c.cable);
        s.cable_net.push_back(c.net);
    }
    s.pogo_use = r.pogo_use;
    chitos::board wired = b;
    const auto routes = chitos::apply_selection(wired, s);
    return chitos::check_routes(wired, routes);
}

std::vector<chitos::tiled_routing> first_two(const chitos::board& b, const std::vector<chitos::net_pin>& lost = {})
{
    std::vector<chitos::tiled_routing> out;
    chitos::route_tile_by_tile(b, lost, [&] { return out.size() > 1; }, [&](const auto& r) { out.push_back(r); });
    return out;
}

TEST(TileRouter, RoutesEveryPadByTheRules)
{
    for (const std::string name : {"tetra", "three_net", "three_net_strip", "octahedron_lamp"}) {
        const auto b = chitos::testing::design_board(name);
        const auto found = first_two(b);
        ASSERT_FALSE(found.empty()) << name;
        for (const auto& r : found) EXPECT_EQ(checked(b, r).messages, std::vector<std::string>{}) << name;
    }
}

TEST(TileRouter, LaterRoutingsAreCheaper)
{
    const auto found = first_two(chitos::testing::design_board("tetra"));
    ASSERT_EQ(found.size(), 2u);
    EXPECT_LT(found[1].cost, found[0].cost);
}

TEST(TileRouter, LostPinsGetNoCable)
{
    const auto b = chitos::testing::design_board("tetra");
    const int pin = b.graph.nodes[b.terminals[1].nodes.back()].resource;
    const auto found = first_two(b, {{1, pin}});
    ASSERT_FALSE(found.empty());
    for (const auto& c : found.back().cables)
        for (const int v : {c.cable.from, c.cable.to}) EXPECT_NE(b.graph.nodes[v].resource, pin);
    const auto v = checked(b, found.back());
    EXPECT_EQ(v.nets[1].terminals - v.nets[1].reached, 1);
}

TEST(TileRouter, EndsByItselfWithTheCheapestLast)
{
    std::vector<double> costs;
    chitos::route_tile_by_tile(chitos::testing::design_board("tetra"), {}, [] { return false; }, [&](const auto& r) { costs.push_back(r.cost); });
    ASSERT_FALSE(costs.empty());
    for (std::size_t i = 1; i < costs.size(); ++i) EXPECT_LT(costs[i], costs[i - 1]);
}

TEST(TileRouter, EndsWhenTold)
{
    int found = 0;
    chitos::route_tile_by_tile(chitos::testing::design_board("tetra"), {}, [] { return true; }, [&](const auto&) { ++found; });
    EXPECT_EQ(found, 0);
}

}  // namespace
