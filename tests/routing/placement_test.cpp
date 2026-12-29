#include <gtest/gtest.h>

#include <algorithm>
#include <string>
#include <vector>

#include "routing/cables.hpp"
#include "routing/placement.hpp"
#include "routing/select.hpp"
#include "fixtures/designs.hpp"

namespace {

using chitos::layer_side;
using chitos::vec2;
using chitos::testing::pad_called;
using chitos::testing::part_called;

using lines = std::vector<std::string>;

// A board of three_net with one hand-laid cable of the LED net.
class PlacementTest : public ::testing::Test {
protected:
    chitos::board b = chitos::testing::design_board("three_net");

    int node_of(const std::string& part, const std::string& pad) const
    {
        const chitos::part& pt = part_called(b, part);
        for (std::size_t i = 0; i < pt.pads.size(); ++i)
            if (pt.pads[i].name == pad) return pt.pad_nodes[i].front();
        throw std::out_of_range{pad};
    }

    // From one pad through holes to another, starting on top.
    std::vector<chitos::net_route> lay(int from, const std::vector<vec2>& holes, int to)
    {
        chitos::cable_candidate c;
        c.face = b.graph.nodes[from].face;
        c.from = from;
        c.to = to;
        vec2 at = b.graph.nodes[from].pos;
        layer_side side = layer_side::top;
        for (const vec2& h : holes) {
            c.segments.push_back({at, h, side});
            c.holes.push_back(h);
            at = h;
            side = side == layer_side::top ? layer_side::bottom : layer_side::top;
        }
        c.segments.push_back({at, b.graph.nodes[to].pos, side});
        chitos::selection s;
        s.cables = {c};
        s.cable_net = {2};
        return chitos::apply_selection(b, s);
    }
};

bool any_says(const lines& messages, const std::string& what)
{
    for (const std::string& m : messages)
        if (m.find(what) != std::string::npos) return true;
    return false;
}

TEST_F(PlacementTest, CableBesideThePartsIsFine)
{
    const auto routes = lay(node_of("D2", "2"), {}, node_of("D3", "2"));
    EXPECT_EQ(chitos::placement_errors(b, routes), lines{});
}

// From the outer pad of D2 straight inwards, over the LED itself.
TEST_F(PlacementTest, CableOverAPartIsCaught)
{
    const chitos::face& f = b.net.faces[3];
    const vec2 inside = f.centroid();
    const auto routes = lay(node_of("D2", "1"), {inside, inside + 5 * f.side_point(0, 0).normalized()}, node_of("D3", "2"));
    const auto errors = chitos::piece_errors(b, routes);
    ASSERT_EQ(errors.size(), 1u);
    EXPECT_TRUE(any_says(errors, "D2 pad 1 to hole 0 (top) runs off the tile or into a part on tile 3")) << errors[0];
}

TEST_F(PlacementTest, CableOffTheTileIsCaught)
{
    const auto& f = b.net.faces[3];
    const vec2 outside = f.side_point(0, 0.5) + (f.side_point(0, 0.5) - f.centroid()) * 0.1;
    const auto routes = lay(node_of("D2", "2"), {outside, f.centroid()}, node_of("D3", "2"));
    EXPECT_TRUE(any_says(chitos::piece_errors(b, routes), "runs off the tile"));
}

TEST_F(PlacementTest, HoleUnderAPartOrOnAPadIsCaught)
{
    const chitos::part& led = part_called(b, "D3");
    const auto on_pad = lay(node_of("D2", "2"), {pad_called(led, "1").pos, b.net.faces[3].centroid()}, node_of("D3", "2"));
    const auto errors = chitos::hole_errors(b, on_pad);
    EXPECT_TRUE(any_says(errors, "is on a pad"));
    EXPECT_TRUE(any_says(errors, "is under D3"));
}

TEST_F(PlacementTest, HoleTooNearThePrintedEdgeIsCaught)
{
    const chitos::face& f = b.net.faces[3];
    const vec2 in = (f.centroid() - f.side_point(0, 0.5)).normalized();
    const double wall_end = 0.8 + b.params.hole_diameter() / 2 + b.params.holeWeb;
    const auto through = [&](double depth) {
        return chitos::hole_errors(b, lay(node_of("D2", "2"), {f.side_point(0, 0.5) + depth * in, f.centroid()}, node_of("D3", "2")));
    };
    EXPECT_TRUE(any_says(through(wall_end - 0.01), "hole 0 (top) is too close to the edge on tile 3"));
    EXPECT_FALSE(any_says(through(wall_end + 0.01), "too close to the edge"));
}

// The cable is soldered to the pin's tail on top; it may not dive under the housing the pin stands in.
TEST_F(PlacementTest, UndersideCableUnderItsOwnHousingIsCaught)
{
    const chitos::pogo_connector* own = nullptr;
    for (const auto& c : b.connectors)
        if (c.pad_face == 3) own = &c;
    ASSERT_NE(own, nullptr);
    const int q = own->pairs.front();
    const int tail = b.pogo_pad_nodes[q];
    const vec2 in = (b.net.faces[3].centroid() - own->female_centre).normalized();
    const vec2 far_side = own->female_centre + 12 * in;
    const vec2 past = own->female_centre + 3 * in;  // still under the housing
    auto routes = lay(node_of("D2", "2"), {far_side, past}, tail);
    routes[2].edges.push_back(q);
    EXPECT_TRUE(any_says(chitos::housing_errors(b, routes), "runs into connector"));
    EXPECT_TRUE(any_says(chitos::housing_errors(b, routes), "is under connector"));
}

TEST_F(PlacementTest, ConnectorInUseWhereAPartStandsIsCaught)
{
    b.connector_blocker[b.pogos[0].connector] = 0;
    std::vector<chitos::net_route> routes(b.terminals.size());
    routes[0] = {"BAT", {0}};
    EXPECT_TRUE(any_says(chitos::housing_errors(b, routes), b.parts[0].id + " stands"));
}

TEST_F(PlacementTest, ConnectorsInUseInEachOthersWayAreCaught)
{
    std::vector<chitos::net_route> routes(b.terminals.size());
    routes[0] = {"BAT", {b.connectors[0].pairs[0], b.connectors[1].pairs[0]}};
    EXPECT_FALSE(any_says(chitos::housing_errors(b, routes), "in each other's way"));
    const std::vector<int> pairs = b.connectors[1].pairs;
    b.connectors[1] = b.connectors[0];
    b.connectors[1].pairs = pairs;
    EXPECT_TRUE(any_says(chitos::housing_errors(b, routes), "connector 0 and connector 1 are in each other's way"));
}

// A cable's hole that would leave less than holeWeb beside the hole of a tail.
TEST_F(PlacementTest, HoleCrowdingATailIsCaught)
{
    const auto usable = std::find(b.connector_blocker.begin(), b.connector_blocker.end(), -1);
    ASSERT_NE(usable, b.connector_blocker.end());
    const int q = b.connectors[usable - b.connector_blocker.begin()].pairs[0];
    const chitos::pogo_pair& pair = b.pogos[q];
    const vec2 in = (b.net.faces[pair.pin_face].centroid() - pair.pin).normalized();
    const double least = (b.params.hole_diameter() + chitos::tail_hole) / 2 + b.params.holeWeb;
    const auto errors = [&](double away) {
        chitos::cable_candidate c;
        c.face = pair.pin_face;
        c.from = c.to = b.pogo_pin_nodes[q];
        c.holes = {pair.pin + away * in};
        c.segments = {{pair.pin, c.holes[0], layer_side::top}, {c.holes[0], pair.pin, layer_side::bottom}};
        chitos::selection s;
        s.cables = {c};
        s.cable_net = {2};
        s.pogo_use = {{q, 2}};
        return chitos::housing_errors(b, chitos::apply_selection(b, s));
    };
    const std::string what = "is too close to " + b.graph.nodes[b.pogo_pin_nodes[q]].label;
    EXPECT_TRUE(any_says(errors(least - 0.01), what));
    EXPECT_FALSE(any_says(errors(least + 0.01), what));
}

// Every cable the router may choose keeps clear of the housings it is soldered to.
TEST_F(PlacementTest, OfferedCablesStayOffTheirOwnHousings)
{
    const auto offered = chitos::offer_cables(b);
    ASSERT_FALSE(offered.empty());
    int tails = 0;
    for (const auto& o : offered)
        for (std::size_t q = 0; q < b.pogos.size(); ++q)
            for (const int v : {b.pogo_pin_nodes[q], b.pogo_pad_nodes[q]}) {
                if (v != o.cable.from && v != o.cable.to) continue;
                ++tails;
                for (const auto& s : o.cable.segments)
                    if (s.side == layer_side::bottom)
                        EXPECT_FALSE(chitos::runs_into_housing(b.connectors[b.pogos[q].connector], o.cable.face, s.a, s.b, b.params));
            }
    EXPECT_GT(tails, 0);
}

TEST_F(PlacementTest, OfferedHolesLeaveTheTilesARim)
{
    for (const std::string name : {"tetra", "three_net"}) {
        const chitos::board made = chitos::testing::design_board(name);
        const double clearance = made.params.hole_diameter() / 2 + made.params.holeWeb - 1e-9;
        for (const auto& o : chitos::offer_cables(made))
            for (const vec2& h : o.cable.holes)
                EXPECT_TRUE(chitos::well_inside(chitos::printed_tile(made.net, o.cable.face), h, clearance)) << name << " tile " << o.cable.face;
    }
}

}  // namespace
