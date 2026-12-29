#include <gtest/gtest.h>

#include <functional>
#include <stdexcept>
#include <string>

#include "routing/board.hpp"
#include "design/design.hpp"
#include "engine/export.hpp"
#include "fixtures/designs.hpp"

namespace {

using chitos::testing::design_json;
using chitos::testing::fab_library;
using nlohmann::json;

// What the design's author is told, or an empty string if it builds.
std::string complaint(const std::function<void(json&)>& change)
{
    json j = design_json("three_net");
    change(j);
    try {
        (void)chitos::build_board(chitos::parse_design(j), fab_library());
    } catch (const chitos::design_error& e) {
        return e.what();
    }
    return "";
}

json& part(json& j, const std::string& id)
{
    for (json& p : j["parts"])
        if (p["id"] == id) return p;
    throw std::out_of_range{id};
}

void expect_complaint(const std::function<void(json&)>& change, const std::vector<std::string>& words)
{
    const std::string said = complaint(change);
    for (const std::string& w : words) EXPECT_NE(said.find(w), std::string::npos) << "\"" << said << "\" lacks " << w;
}

TEST(Design, ReadsEveryField)
{
    const auto d = chitos::parse_design(design_json("three_net"));
    EXPECT_EQ(d.pattern.size(), 4u);
    EXPECT_EQ(d.parts.size(), 6u);
    EXPECT_EQ(d.nets, (std::vector<std::string>{"BAT", "SW", "LED", "GND"}));
    EXPECT_EQ(d.pads.size(), 12u);
}

TEST(Design, ReadsWhatTilesAreMadeFrom)
{
    json j = design_json("three_net");
    const auto m = chitos::parse_mesh(j);
    EXPECT_EQ(m.vertices.size(), 4u);
    EXPECT_EQ(m.faces.size(), 4u);
    EXPECT_NEAR(chitos::parse_tile_options(j).longest_edge, 70, 1e-12);
    EXPECT_EQ(chitos::parse_tile_options(j).max_tiles, 12);
    j["longestEdge"] = 0;
    EXPECT_THROW(chitos::parse_tile_options(j), chitos::design_error);
    j["mesh"]["faces"][0][0] = 9;
    EXPECT_THROW(chitos::parse_mesh(j), chitos::design_error);
    j.erase("mesh");
    EXPECT_THROW(chitos::parse_mesh(j), chitos::design_error);
}

TEST(Design, IsBuiltOnItsPattern)
{
    const json j = design_json("three_net");
    const auto b = chitos::testing::design_board("three_net");
    ASSERT_EQ(b.net.faces.size(), 4u);
    for (std::size_t i = 0; i < 4; ++i)
        for (std::size_t k = 0; k < 3; ++k) {
            EXPECT_EQ(b.net.faces[i].flat[k].x(), j["pattern"][i]["flat"][k][0].get<double>());
            EXPECT_EQ(b.net.faces[i].flat[k].y(), j["pattern"][i]["flat"][k][1].get<double>());
        }
    expect_complaint([](json& d) { d.erase("pattern"); }, {"no pattern", "save it again"});
}

TEST(Design, SaysWhatIsWrongWithAPattern)
{
    const auto with = [](const std::function<void(json&)>& change) {
        return [change](json& j) { change(j["pattern"]); };
    };
    expect_complaint([](json& j) { j["pattern"] = "tiles"; }, {"pattern", "list"});
    expect_complaint([](json& j) { j["pattern"] = json::array(); }, {"pattern", "no tiles"});
    expect_complaint(with([](json& p) { p[2].erase("folded"); }), {"pattern[2]", "folded"});
    expect_complaint(with([](json& p) { p[1]["flat"][0] = {1}; }), {"pattern[1].flat[0]", "2 numbers"});
    expect_complaint(with([](json& p) { p[1]["folded"][2][1] = "x"; }), {"pattern[1].folded[2]", "number"});
    EXPECT_THROW(complaint(with([](json& p) { p[3]["folded"][0][2] = 500; })), std::runtime_error);
}

TEST(Design, OverridesParams)
{
    json j = design_json("three_net");
    j["params"] = {{"wHole", 3}, {"milpTimeLimit", 20.5}};
    const auto b = chitos::build_board(chitos::parse_design(j), fab_library());
    EXPECT_NEAR(b.params.wHole, 3, 1e-12);
    EXPECT_NEAR(b.params.milpTimeLimit, 20.5, 1e-12);
}

TEST(Design, JointsPastTheEndGetAPinPerNetThatCrosses)
{
    json j = design_json("three_net");
    j["jointPins"] = {2, 3};
    const auto b = chitos::build_board(chitos::parse_design(j), fab_library());
    EXPECT_EQ(chitos::crossing_nets(b.parts), 4);
    EXPECT_EQ(b.params.pogoPins, (std::vector<int>{2, 3, 4, 4, 4, 4}));
    EXPECT_EQ(chitos::testing::design_board("tetra").params.pogoPins, std::vector<int>(6, 2));
}

TEST(Design, NullJointPinsAreAutomatic)
{
    json j = design_json("three_net");
    j["jointPins"] = {nullptr, 2, nullptr, 5};
    const auto b = chitos::build_board(chitos::parse_design(j), fab_library());
    EXPECT_EQ(b.params.pogoPins, (std::vector<int>{4, 2, 4, 5, 4, 4}));
}

TEST(Design, ConnectorsAreNoLongerThanTheirJoints)
{
    json j = design_json("three_net");
    const chitos::params p;
    const double edge = 70;
    j["params"] = {{"pogoCornerInset", (edge - chitos::pogo_housing_length(3, p)) / 2 - 0.1}};
    const auto b = chitos::build_board(chitos::parse_design(j), fab_library());
    EXPECT_EQ(b.params.pogoPins, std::vector<int>(6, 3));
}

TEST(Design, UnchangedDesignIsAccepted) { EXPECT_EQ(complaint([](json&) {}), ""); }

TEST(Design, MissingOrMistypedFieldsAreNamed)
{
    expect_complaint([](json& j) { j["parts"][2].erase("rot"); }, {"parts[2]", "rot"});
    expect_complaint([](json& j) { j["parts"][1]["pos"] = {1, "x"}; }, {"parts[1].pos", "number"});
    expect_complaint([](json& j) { j["parts"][1]["pos"] = {1, 2, 3}; }, {"parts[1].pos", "2 numbers"});
    expect_complaint([](json& j) { j["jointPins"] = {7}; }, {"jointPins[0]", "2 to 5"});
    expect_complaint([](json& j) { j["jointPins"] = {nullptr, 0}; }, {"jointPins[1]", "2 to 5"});
    expect_complaint([](json& j) { j["version"] = 3; }, {"version"});
    expect_complaint([](json& j) { j["params"] = {{"cableAwg", 24}}; }, {"params", "22"});
}

TEST(Design, RepeatedNamesAreRejected)
{
    expect_complaint([](json& j) { part(j, "D2")["id"] = "D1"; }, {"two parts", "D1"});
    expect_complaint([](json& j) { j["nets"][1]["name"] = "BAT"; }, {"two nets", "BAT"});
}

TEST(Design, ReferencesToNothingAreRejected)
{
    expect_complaint([](json& j) { part(j, "R1")["footprint"] = "R_9999"; }, {"R1", "R_9999", "library"});
    expect_complaint([](json& j) { j["pads"][0]["part"] = "Q7"; }, {"no part", "Q7"});
    expect_complaint([](json& j) { j["pads"][0]["net"] = "VCC"; }, {"no net", "VCC"});
    expect_complaint([](json& j) { j["pads"].push_back({{"part", "R1"}, {"pad", "3"}, {"net", "GND"}}); }, {"R1", "no pad 3"});
    expect_complaint([](json& j) { part(j, "R1")["tile"] = 4; }, {"R1", "tile 4", "only 4"});
    expect_complaint([](json& j) { part(j, "R1")["tile"] = -1; }, {"R1", "tile -1"});
}

TEST(Design, PadOnTwoNetsIsRejected)
{
    expect_complaint([](json& j) { j["pads"].push_back({{"part", "R1"}, {"pad", "1"}, {"net", "GND"}}); },
                     {"R1 pad 1", "SW", "GND"});
    EXPECT_EQ(complaint([](json& j) { j["pads"].push_back(j["pads"][0]); }), "");  // said twice, same net
}

// The leads of a 0.65 mm pitch package leave no room for two hookup wires side by side.
TEST(Design, PadsTooCloseToSolderAreRejected)
{
    const auto with_chip = [](const std::string& second_net) {
        return [second_net](json& j) {
            json& r = part(j, "R1");
            r["footprint"] = "TSSOP-24-EP";
            for (json& p : j["pads"])
                if (p["part"] == "R1" && p["pad"] == "2") p["net"] = second_net;
        };
    };
    expect_complaint(with_chip("LED"), {"R1 pad 1", "R1 pad 2", "0.65 mm", "1.57 mm"});
    EXPECT_EQ(complaint(with_chip("SW")), "");  // one net: a short between them does no harm
}

}  // namespace
