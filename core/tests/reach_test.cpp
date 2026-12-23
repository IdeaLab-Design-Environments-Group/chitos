#include <gtest/gtest.h>

#include <array>
#include <string>

#include "chitos/reach.hpp"
#include "chitos/solve.hpp"
#include "designs.hpp"

namespace {

using chitos::testing::design_json;
using chitos::testing::fab_library;
using nlohmann::json;

chitos::reach_report reach_of(const chitos::board& b) { return chitos::check_reach(b, chitos::offer_cables(b)); }

chitos::board built(const json& j) { return chitos::build_board(chitos::parse_design(j), fab_library()); }

TEST(Reach, NothingIsLostOnADesignThatRoutes)
{
    const auto r = reach_of(chitos::testing::design_board("tetra"));
    EXPECT_TRUE(r.lost.empty());
    EXPECT_EQ(r.messages, std::vector<std::string>{});
}

// Tiles this small have no joint a connector fits.
TEST(Reach, TileWithoutAConnectorIsNamed)
{
    json j = design_json("three_net");
    j["longestEdge"] = 30;
    j["parts"] = json::array();
    const auto net = built([&] { json k = j; k["pads"] = json::array(); return k; }()).net;
    for (int f : {0, 1}) {
        const chitos::vec2 c = net.faces[f].centroid();
        j["parts"].push_back({{"id", "R" + std::to_string(f)}, {"footprint", "R_1206"}, {"tile", f}, {"pos", {c.x(), c.y()}}, {"rot", 0}});
    }
    j["pads"] = {{{"part", "R0"}, {"pad", "1"}, {"net", "BAT"}}, {{"part", "R1"}, {"pad", "1"}, {"net", "BAT"}}};
    const auto b = built(j);
    ASSERT_TRUE(b.connectors.empty());
    const auto r = reach_of(b);
    ASSERT_EQ(r.messages.size(), 1u);
    EXPECT_NE(r.messages[0].find("no connector fits any joint of tile"), std::string::npos) << r.messages[0];
    EXPECT_EQ(r.lost.size(), 1u);

    // and the solve still answers, with the reason and no list of what follows from it
    const auto s = chitos::solve(b);
    EXPECT_FALSE(s.check.ok);
    ASSERT_FALSE(s.check.messages.empty());
    EXPECT_EQ(s.check.messages, r.messages);
}

// An unwired pad right in front of a wired one leaves no way in on top.
TEST(Reach, BoxedInPadIsNamed)
{
    json j = design_json("three_net");
    const auto net = chitos::testing::design_board("three_net").net;
    // R1 in the corner of tile 2, its pad 1 against both edges
    j["jointPins"] = std::vector<int>(6, 2);
    const chitos::vec2 corner = net.faces[2].flat[0];
    const chitos::vec2 in = (net.faces[2].centroid() - corner).normalized();
    for (json& p : j["parts"])
        if (p["id"] == "R1") {
            const chitos::vec2 at = corner + 4.8 * in;
            p["pos"] = {at.x(), at.y()};
            p["rot"] = std::atan2(in.y(), in.x()) * 180 / M_PI;
        }
    for (json& p : j["parts"])
        if (p["id"] == "D1") {
            const chitos::vec2 c = net.faces[2].centroid();
            p["pos"] = {c.x(), c.y()};
        }
    const auto r = reach_of(built(j));
    ASSERT_EQ(r.messages.size(), 1u);
    EXPECT_NE(r.messages[0].find("R1 pad 1 is boxed in on tile 2"), std::string::npos) << r.messages[0];
    EXPECT_NE(r.messages[0].find("SW"), std::string::npos);
}

// With one cable per pad, four pads of a net can only be joined in pairs: what fits is kept, the rest named.
TEST(Solve, CrowdedPadsAreNamed)
{
    json j = design_json("three_net");
    auto& pads = j["pads"];
    for (auto it = pads.begin(); it != pads.end();) it = (*it)["net"] == "LED" ? it + 1 : pads.erase(it);
    auto b = built(j);
    for (auto& n : b.graph.nodes)
        if (n.kind == chitos::node_kind::pad) n.cable_limit = 1;
    const auto s = chitos::solve(b);
    EXPECT_FALSE(s.check.ok);
    ASSERT_EQ(s.check.messages.size(), 2u);
    for (const std::string& m : s.check.messages) EXPECT_EQ(m.rfind("LED: no room for a cable to ", 0), 0u) << m;
    EXPECT_EQ(chitos::count_edges(s, 2, chitos::edge_kind::pad), 1);
    EXPECT_LT(s.stats.objective, 1000);  // the price of leaving pads out is not part of the cost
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
    EXPECT_EQ(s.check.messages[0].rfind("3 nets join parts on different tiles, more than a connector has pins: 2 at ", 0), 0u)
        << s.check.messages[0];
    EXPECT_NE(s.check.messages[0].find("hinge 1"), std::string::npos) << s.check.messages[0];
    EXPECT_NE(s.check.messages[1].find(": no room for a cable to "), std::string::npos) << s.check.messages[1];
    EXPECT_EQ(chitos::connectors_used(s).size(), 1u);
}

// Tiles without parts, or parts without nets, are fine as they are.
TEST(Solve, NothingToRouteVerifies)
{
    json j = design_json("three_net");
    j["pads"] = json::array();
    for (const int edge : {30, 70}) {
        j["longestEdge"] = edge;
        if (edge == 30) j["parts"] = json::array();
        else j["parts"] = design_json("three_net")["parts"];
        const auto s = chitos::solve(built(j));
        EXPECT_TRUE(s.check.ok) << edge;
        EXPECT_EQ(s.check.messages, std::vector<std::string>{}) << edge;
        EXPECT_TRUE(chitos::connectors_used(s).empty()) << edge;
    }
}

}  // namespace
