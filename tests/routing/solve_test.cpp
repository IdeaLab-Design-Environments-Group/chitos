#include <gtest/gtest.h>

#include <algorithm>
#include <array>
#include <future>
#include <map>
#include <set>
#include <string>
#include <utility>
#include <vector>

#include "routing/placement.hpp"
#include "routing/solve.hpp"
#include "routing/tile_tree.hpp"
#include "fixtures/designs.hpp"

namespace {

using chitos::testing::design_json;
using chitos::testing::solved;
using nlohmann::json;

chitos::board built(const json& j) { return chitos::build_board(chitos::parse_design(j), chitos::testing::fab_library()); }

const char* const designs[] = {"tetra", "tetra_four_pin_hinge", "tetra_five_pin", "cube", "three_net"};

class SolvedDesign : public ::testing::TestWithParam<const char*> {
protected:
    const chitos::solution& s = solved(GetParam());
};

INSTANTIATE_TEST_SUITE_P(Designs, SolvedDesign, ::testing::ValuesIn(designs),
                         [](const auto& info) { return std::string{info.param}; });

TEST_P(SolvedDesign, Verifies)
{
    EXPECT_TRUE(s.check.ok);
    EXPECT_EQ(s.check.messages, std::vector<std::string>{});
    EXPECT_TRUE(s.check.shorts.empty());
    ASSERT_EQ(s.check.nets.size(), s.b.terminals.size());
    for (const auto& n : s.check.nets) {
        EXPECT_TRUE(n.connected) << n.net;
        EXPECT_EQ(n.reached, n.terminals) << n.net;
        EXPECT_GE(n.terminals, 2) << n.net;
    }
    ASSERT_TRUE(s.stats.gap.has_value());
    // without a proof only where patience ended the search
    EXPECT_TRUE(*s.stats.gap <= s.b.params.milpGap + 1e-9 || s.stats.seconds > s.b.params.searchPatience) << *s.stats.gap;
}

// The verifier's own checks, one by one, so that a failure names the rule.
TEST_P(SolvedDesign, CablesLieWhereTheyCan)
{
    EXPECT_EQ(chitos::piece_errors(s.b, s.routes), std::vector<std::string>{});
    EXPECT_EQ(chitos::hole_errors(s.b, s.routes), std::vector<std::string>{});
    EXPECT_EQ(chitos::housing_errors(s.b, s.routes), std::vector<std::string>{});
}

// Faces connect only through pogo connectors: every other used edge stays on one face.
TEST_P(SolvedDesign, FacesMeetOnlyThroughPogoPins)
{
    const auto& g = s.b.graph;
    int contacts = 0;
    for (const auto& r : s.routes)
        for (const int i : r.edges) {
            const bool contact = g.edges[i].kind == chitos::edge_kind::pogo;
            contacts += contact ? 1 : 0;
            EXPECT_EQ(g.nodes[g.edges[i].a].face == g.nodes[g.edges[i].b].face, !contact) << r.net << " edge " << i;
        }
    EXPECT_GT(contacts, 0);
}

// All tiles of these designs have pads of a shared net, so a tree over them has one connector less than tiles.
TEST_P(SolvedDesign, ConnectorsFormATreeOverTheTiles)
{
    EXPECT_EQ(chitos::tile_tree_errors(s.b, s.routes), std::vector<std::string>{});
    EXPECT_EQ(chitos::connectors_used(s).size(), s.b.net.faces.size() - 1);
}

TEST_P(SolvedDesign, PadsTakeNoMoreCablesThanFit)
{
    std::map<int, int> cables;
    for (const auto& r : s.routes)
        for (const int i : r.edges)
            if (s.b.graph.edges[i].kind == chitos::edge_kind::pad)
                for (const int v : {s.b.graph.edges[i].a, s.b.graph.edges[i].b}) ++cables[v];
    for (const auto& [v, count] : cables)
        if (s.b.graph.nodes[v].kind == chitos::node_kind::pad)
            EXPECT_LE(count, s.b.graph.nodes[v].cable_limit) << s.b.graph.nodes[v].label;
}

TEST(Solve, GroupsOfNetsNeedNotMeet)
{
    json j = design_json("three_net");
    j["pads"] = {{{"part", "BT1"}, {"pad", "1"}, {"net", "BAT"}}, {{"part", "S1"}, {"pad", "2"}, {"net", "BAT"}},
                 {{"part", "R1"}, {"pad", "1"}, {"net", "SW"}}, {{"part", "D2"}, {"pad", "1"}, {"net", "SW"}}};
    const auto s = chitos::solve(built(j));
    EXPECT_TRUE(s.check.ok);
    EXPECT_EQ(chitos::connectors_used(s).size(), 2u);
}

// Two resistors on opposite faces of the cube, with nothing on the tiles between.
TEST(Solve, NetPassesThroughAnEmptyTile)
{
    json j = design_json("cube");
    const auto net = chitos::testing::design_board("cube").net;
    std::set<int> beside{0};
    for (const chitos::joint& joint : chitos::net_joints(net))
        if (joint.face_a == 0 || joint.face_b == 0) beside.insert({joint.face_a, joint.face_b});
    int across = 0;
    while (beside.count(across)) ++across;
    j["parts"] = json::array();
    j["pads"] = json::array();
    for (const int f : {0, across}) {
        const chitos::vec2 c = net.faces[f].centroid();
        const std::string id = "R" + std::to_string(f);
        j["parts"].push_back({{"id", id}, {"footprint", "R_1206"}, {"tile", f}, {"pos", {c.x(), c.y()}}, {"rot", 0}});
        j["pads"].push_back({{"part", id}, {"pad", "1"}, {"net", "GND"}});
    }
    const auto s = chitos::solve(built(j));
    EXPECT_TRUE(s.check.ok);
    EXPECT_EQ(s.check.messages, std::vector<std::string>{});
    EXPECT_EQ(chitos::connectors_used(s).size(), 2u);
}

// Four nets ask for 4 pins, but turned like this the resistor leaves no room beside connectors that long.
TEST(Solve, OpenJointsTakeFewerPinsWhenPadsAreLeftOut)
{
    json j = design_json("three_net");
    for (json& pt : j["parts"]) {
        if (pt["id"] == "R1") pt.update({{"pos", {60.5, 49.4}}, {"rot", 45}});
        if (pt["id"] == "D1") pt.update({{"pos", {63.6, 18.1}}, {"rot", 315}});
        if (pt["id"] == "D2") pt.update({{"pos", {-0.7, 15.1}}, {"rot", 135}});
        if (pt["id"] == "D3") pt.update({{"pos", {8.7, 39.3}}, {"rot", 270}});
    }
    const auto b = built(j);
    EXPECT_EQ(b.params.pogoPins, std::vector<int>(6, 4));
    const auto s = chitos::solve(b);
    EXPECT_TRUE(s.check.ok);
    EXPECT_EQ(s.check.messages, std::vector<std::string>{});
    EXPECT_EQ(s.b.params.pogoPins, std::vector<int>(6, 3));
}

// The least costs found with milpGap 0 and up to 20 cableCandidates, but for three_net only what the defaults reach:
// it routes only with cables offered in later turns, and more cableCandidates have found 766.80.
TEST(Solve, CostsStayNearTheBest)
{
    const std::map<std::string, double> best{{"tetra", 1373.66}, {"cube", 2663.11}, {"three_net", 746.51}};
    for (const auto& [name, cost] : best) {
        const chitos::solution& s = solved(name);
        EXPECT_LE(s.stats.objective, cost * (1 + s.b.params.milpGap) + 0.01) << name;
    }
}

// Every better routing handed out on the way is one a user could build.
TEST(Solve, BetterRoutingsReachMorePadsOrGetCheaper)
{
    std::vector<std::pair<std::size_t, double>> costs;
    const auto last = chitos::solve(chitos::testing::design_board("three_net"), [&](const chitos::solution& s) {
        EXPECT_EQ(s.check.ok, s.stats.pads_left == 0);
        EXPECT_TRUE(s.check.shorts.empty());
        EXPECT_EQ(s.check.messages.size(), s.stats.pads_left);
        for (const std::string& m : s.check.messages) {
            EXPECT_NE(m.find(": no cable to "), std::string::npos) << m;
            EXPECT_TRUE(m.ends_with(" yet")) << m;
        }
        EXPECT_EQ(s.routes.size(), 4u);
        costs.push_back({s.stats.pads_left, s.stats.objective});
    });
    ASSERT_FALSE(costs.empty());
    EXPECT_GT(costs.front().first, 0u);
    EXPECT_TRUE(std::is_sorted(costs.rbegin(), costs.rend()));
    EXPECT_EQ(last.stats.pads_left, 0u);
    EXPECT_GE(costs.back().second, last.stats.objective - 1e-6);
}

// Three nets from tile 2 to tile 3. A second way round would close a loop, so one connector has to carry them all.
json three_nets_between_two_tiles()
{
    json j = design_json("three_net");
    j["pads"] = json::array();
    for (const auto& [net, from, to] : {std::array{"BAT", "R1", "D2"}, {"SW", "D1", "D3"}}) {
        j["pads"].push_back({{"part", from}, {"pad", "1"}, {"net", net}});
        j["pads"].push_back({{"part", to}, {"pad", "1"}, {"net", net}});
    }
    j["pads"].push_back({{"part", "R1"}, {"pad", "2"}, {"net", "LED"}});
    j["pads"].push_back({{"part", "D2"}, {"pad", "2"}, {"net", "LED"}});
    return j;
}

TEST(Solve, OneConnectorCarriesAllNetsOfTwoTiles)
{
    const auto s = chitos::solve(built(three_nets_between_two_tiles()));
    EXPECT_TRUE(s.check.ok);
    EXPECT_EQ(s.check.messages, std::vector<std::string>{});
    const auto used = chitos::connectors_used(s);
    ASSERT_EQ(used.size(), 1u);
    EXPECT_EQ(s.b.connectors[used.front()].pairs.size(), 3u);
}

TEST(Solve, TooFewPinsForTheNetsAreNamed)
{
    json j = three_nets_between_two_tiles();
    j["jointPins"] = std::vector<int>(6, 2);
    const auto s = chitos::solve(built(j));
    EXPECT_FALSE(s.check.ok);
    ASSERT_EQ(s.check.messages.size(), 2u);
    EXPECT_EQ(s.check.messages[0].rfind("3 nets join parts on different tiles, more than any connector has pins: set to 2 at ", 0), 0u)
        << s.check.messages[0];
    EXPECT_NE(s.check.messages[0].find("hinge 1"), std::string::npos) << s.check.messages[0];
    EXPECT_NE(s.check.messages[1].find(": no room for a cable to "), std::string::npos) << s.check.messages[1];
    EXPECT_EQ(chitos::connectors_used(s).size(), 1u);
}

TEST(Solve, PinsThatFitAreToldFromPinsThatAreSet)
{
    json j = three_nets_between_two_tiles();
    j["jointPins"] = std::vector<int>(6, 2);
    auto b = built(j);
    b.pins_open.assign(b.pins_open.size(), 1);
    b.pins_open.front() = 0;
    const auto s = chitos::solve(b);
    ASSERT_FALSE(s.check.messages.empty());
    const std::string& m = s.check.messages.front();
    EXPECT_NE(m.find(": set to 2 at seam 1; no more than 2 fit at "), std::string::npos) << m;
}

// LEDs at all three corners of its narrow tiles leave room for hardly any other way than one chain of tiles.
TEST(Solve, FullPyramidRoutes)
{
    json j = design_json("hexagonal_pyramid");
    j["params"]["searchPatience"] = 0;
    const auto s = chitos::solve(built(j));
    EXPECT_EQ(s.check.messages, std::vector<std::string>{});
    EXPECT_TRUE(s.check.ok);
}

// A socket with 14 pads and five nets for the connectors: far too many cables to choose from in one search.
TEST(Solve, BoardWithAMicrocontrollerRoutes)
{
    json j = design_json("mood_light");
    j["params"]["searchPatience"] = 0;
    const auto s = chitos::solve(built(j));
    EXPECT_EQ(s.check.messages, std::vector<std::string>{});
    EXPECT_TRUE(s.check.ok);
    EXPECT_LT(s.stats.seconds, s.b.params.milpTimeLimit);
}

TEST(Solve, StopsWhenNothingCheaperTurnsUp)
{
    json j = design_json("cube");
    j["params"]["searchPatience"] = 0;
    const auto s = chitos::solve(built(j));
    EXPECT_TRUE(s.check.ok);
    EXPECT_TRUE(!s.stats.gap || *s.stats.gap > s.b.params.milpGap);  // cut short
    EXPECT_LT(s.stats.seconds, solved("cube").stats.seconds);
}

TEST(Solve, StopsTooWhenAPadIsOutOfReach)
{
    json j = design_json("three_net");
    for (json& pt : j["parts"]) {
        if (pt["id"] == "R1") pt.update({{"pos", {71.3, 36.4}}, {"rot", 180}});
        if (pt["id"] == "D1") pt.update({{"pos", {59.3, 29.3}}, {"rot", 270}});
        if (pt["id"] == "D2") pt.update({{"pos", {-2.2, 30.5}}, {"rot", 45}});
        if (pt["id"] == "D3") pt.update({{"pos", {28.3, 55.5}}, {"rot", 225}});
    }
    auto patient = std::async(std::launch::async, [b = built(j)] { return chitos::solve(b); });
    j["params"]["searchPatience"] = 1;
    const auto s = chitos::solve(built(j));
    EXPECT_EQ(s.stats.pads_left, 1u);
    EXPECT_LT(s.stats.seconds, 0.7 * patient.get().stats.seconds);
}

TEST(Solve, NoTimeStillGivesARouting)
{
    json j = design_json("cube");
    j["params"]["milpTimeLimit"] = 0.001;
    std::vector<std::size_t> left;
    const auto s = chitos::solve(built(j), [&](const chitos::solution& better) { left.push_back(better.stats.pads_left); });
    ASSERT_FALSE(left.empty());
    EXPECT_EQ(s.stats.pads_left, left.back());
    EXPECT_GT(chitos::connectors_used(s).size(), 0u);
    EXPECT_TRUE(s.check.shorts.empty());
}

TEST(Solve, VerifierCatchesBridgeBetweenNets)
{
    auto s = solved("three_net");
    auto& g = s.b.graph;
    // a wire from a pad of one net to a pad of the next, added to the first, joins the two trees
    const int bat = s.b.terminals[0].nodes.front();
    const int sw = s.b.terminals[1].nodes.front();
    s.routes[0].edges.push_back(static_cast<int>(g.edges.size()));
    g.edges.push_back({bat, sw, chitos::edge_kind::run, chitos::layer_side::top, 1.0});
    const auto v = chitos::verify(g, s.b.terminals, s.routes, chitos::pogo_close_tol, s.b.params);
    EXPECT_FALSE(v.ok);
    EXPECT_FALSE(v.shorts.empty());
}

TEST(Solve, VerifierCatchesCutWire)
{
    auto s = solved("three_net");
    auto& bat = s.routes[0].edges;
    ASSERT_FALSE(bat.empty());
    bat.erase(bat.begin());  // a tree edge: removing it cuts a terminal off
    const auto v = chitos::verify(s.b.graph, s.b.terminals, s.routes, chitos::pogo_close_tol, s.b.params);
    EXPECT_FALSE(v.ok);
    EXPECT_LT(v.nets[0].reached, v.nets[0].terminals);
}

// three_net on a pattern of four tiles in a row, where the core's own has three round the middle one.
TEST(Solve, RoutesOnAPatternCutElsewhere)
{
    const auto s = chitos::solve(chitos::testing::design_board("three_net_strip"));
    EXPECT_EQ(s.b.net.faces[3].parent, 2);
    EXPECT_TRUE(s.check.ok);
    EXPECT_EQ(s.check.messages, std::vector<std::string>{});
}

// A battery on the widest tile and an LED on each other one: the net under the cell has to leave its tile twice.
TEST(Solve, BatteryInTheMiddleOfTheTilesRoutes)
{
    for (const std::string name : {"house_lamp", "church_lamp", "octahedron_lamp"}) {
        const auto s = chitos::solve(chitos::testing::design_board(name));
        EXPECT_TRUE(s.check.ok) << name;
        EXPECT_EQ(s.check.messages, std::vector<std::string>{}) << name;
        const auto& holder = chitos::testing::part_called(s.b, "BT1");
        int cables = 0;
        for (const auto& at : holder.pad_nodes)
            for (const int v : at)
                if (s.b.graph.nodes[v].drilled)
                    for (const auto& r : s.routes)
                        for (const int e : r.edges) cables += s.b.graph.edges[e].a == v || s.b.graph.edges[e].b == v ? 1 : 0;
        EXPECT_EQ(cables, 2) << name;
    }
}

}  // namespace
