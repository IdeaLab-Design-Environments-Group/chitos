#include <gtest/gtest.h>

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

TEST(Reach, EveryPadOfTheTestDesignsCanBeReached)
{
    for (const char* name : {"tetra", "three_net"}) {
        const auto r = reach_of(chitos::testing::design_board(name));
        EXPECT_TRUE(r.lost.empty()) << name;
        EXPECT_TRUE(r.messages.empty()) << name;
    }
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

    // and the solve still answers, with the reason first
    const auto s = chitos::solve(b);
    EXPECT_FALSE(s.check.ok);
    ASSERT_FALSE(s.check.messages.empty());
    EXPECT_EQ(s.check.messages[0], r.messages[0]);
}

// An unwired pad right in front of a wired one leaves no way in on top.
TEST(Reach, BoxedInPadIsNamed)
{
    json j = design_json("three_net");
    const auto net = chitos::testing::design_board("three_net").net;
    // R1 in the corner of tile 2, its pad 1 against both edges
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
