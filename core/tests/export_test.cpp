#include <gtest/gtest.h>

#include <cmath>

#include <set>
#include <string>

#include "chitos/export.hpp"
#include "designs.hpp"

namespace {

class ExportTest : public ::testing::Test {
protected:
    static void SetUpTestSuite()
    {
        j_ = new nlohmann::json(chitos::result_json(s()));
    }
    static void TearDownTestSuite() { delete j_; }
    static const chitos::solution& s() { return chitos::testing::solved("three_net"); }
    static const nlohmann::json& j() { return *j_; }

private:
    static nlohmann::json* j_;
};

nlohmann::json* ExportTest::j_ = nullptr;

TEST_F(ExportTest, HasEveryTopLevelKey)
{
    const std::set<std::string> expected{"version", "params", "faces", "joints", "holes", "pogoPairs", "pogoConnectors",
                                         "components", "nets", "threading", "verification", "stats"};
    std::set<std::string> keys;
    for (const auto& [key, value] : j().items()) keys.insert(key);
    EXPECT_EQ(keys, expected);
    EXPECT_EQ(j()["version"], 2);
    for (const char* key : {"wPogo", "wirePitch", "pogoPitch", "pogoPins", "cableAwg", "cableDiameter", "holeDiameter"})
        EXPECT_TRUE(j()["params"].contains(key)) << key;
}

TEST_F(ExportTest, FacesCarryPoseAndHinge)
{
    ASSERT_EQ(j()["faces"].size(), 4u);
    EXPECT_TRUE(j()["faces"][0]["hinge"].is_null());
    for (int f = 1; f < 4; ++f) {
        const auto& h = j()["faces"][f]["hinge"];
        ASSERT_TRUE(h.is_object());
        EXPECT_NEAR(h["foldAngle"].get<double>(), s().b.net.faces[f].fold_angle, 1e-12);
        EXPECT_EQ(j()["faces"][f]["sheet"], 0);
    }
    const auto& r = j()["faces"][1]["rotation"];
    EXPECT_NEAR(r[0][1].get<double>(), s().b.net.faces[1].rotation(0, 1), 1e-12);
}

TEST_F(ExportTest, JointsDescribeEveryPairOfTilesThatMeet)
{
    ASSERT_EQ(j()["joints"].size(), 6u);
    for (const auto& q : j()["joints"]) {
        EXPECT_NEAR(q["length"].get<double>(), 70, 1e-9);
        EXPECT_NEAR(q["dihedral"].get<double>(), std::acos(1.0 / 3), 1e-9);
        EXPECT_EQ(q["maxPins"], 5);
        const auto& side = j()["faces"][q["faceA"].get<int>()]["sides"][q["sideA"].get<int>()];
        EXPECT_EQ(side["partnerFace"], q["faceB"]);
        EXPECT_EQ(side["kind"], q["hinge"].get<bool>() ? "hinge" : "seam");
    }
    for (const auto& c : j()["pogoConnectors"]) EXPECT_LT(c["joint"].get<int>(), 6);
}

TEST_F(ExportTest, FacesNameTheirParent)
{
    EXPECT_EQ(j()["faces"][0]["parent"], -1);
    for (int f = 1; f < 4; ++f) EXPECT_EQ(j()["faces"][f]["parent"], s().b.net.faces[f].parent);
}

TEST_F(ExportTest, CountsMatchTheSolution)
{
    EXPECT_EQ(j()["holes"].size(), s().b.holes.size());
    EXPECT_EQ(j()["pogoPairs"].size(), s().b.pogos.size());
    EXPECT_EQ(j()["pogoConnectors"].size(), s().b.connectors.size());
    for (const auto& c : j()["pogoConnectors"]) {
        EXPECT_EQ(c["pairs"].size(), c["pins"].get<std::size_t>());
        EXPECT_EQ(c["pinNets"].size(), c["pins"].get<std::size_t>());
        EXPECT_GT(c["standoff"].get<double>(), 0.0);
        for (const auto& id : c["pairs"]) {
            const auto& q = j()["pogoPairs"][id.get<std::size_t>()];
            EXPECT_EQ(q["connector"], c["id"]);
            EXPECT_EQ(q["base3d"].size(), 3u);
            EXPECT_GT(q["riser"].get<double>(), 0.0);
        }
    }
    ASSERT_EQ(j()["nets"].size(), 4u);
    for (int n = 0; n < 4; ++n) EXPECT_EQ(j()["nets"][n]["segments"].size(), s().routes[n].edges.size());
}

TEST_F(ExportTest, ComponentsCarryTheirFootprintAndNets)
{
    ASSERT_EQ(j()["components"].size(), 6u);
    const auto& holder = j()["components"][0];
    EXPECT_EQ(holder["id"], "BT1");
    EXPECT_NEAR(holder["cell"]["radius"].get<double>(), 10, 1e-9);
    EXPECT_EQ(holder["pads"].size(), 3u);
    const auto& sw = j()["components"][1];
    EXPECT_EQ(sw["footprint"], "Switch_Slide_Top_CnK_JS102011SCQN_8.5x3.5mm");
    EXPECT_FALSE(sw.contains("cell"));
    for (const auto& pad : sw["pads"]) {
        const std::string name = pad["name"];
        EXPECT_EQ(pad["net"], name == "1" ? nlohmann::json("SW") : name == "2" ? nlohmann::json("BAT") : nlohmann::json(nullptr));
        EXPECT_EQ(pad["side"], "top");
    }
}

TEST_F(ExportTest, UsedHolesNamedByNet)
{
    std::set<std::string> nets;
    int used = 0;
    for (const auto& h : j()["holes"])
        if (!h["net"].is_null()) {
            ++used;
            nets.insert(h["net"].get<std::string>());
        }
    EXPECT_GT(used, 0);
    std::set<std::string> threaded{"GND"};  // through the hole under the cell at least
    for (const auto& n : j()["nets"])
        for (const auto& seg : n["segments"])
            if (seg["kind"] == "through") threaded.insert(n["name"].get<std::string>());
    EXPECT_EQ(nets, threaded);
}

// Threading steps cover each net's cables once, solder point to solder point, a net with the battery starting there.
TEST_F(ExportTest, ThreadingCoversEveryCableFromTheBattery)
{
    ASSERT_EQ(j()["threading"].size(), 4u);
    for (std::size_t n = 0; n < 4; ++n) {
        const auto& t = j()["threading"][n];
        EXPECT_EQ(t["net"], j()["nets"][n]["name"]);
        ASSERT_FALSE(t["cables"].empty());
        if (t["net"] == "BAT" || t["net"] == "GND")
            EXPECT_EQ(t["cables"][0]["steps"][0]["label"].get<std::string>().rfind("BT1", 0), 0u);
        std::size_t moves = 0;
        double length = 0;
        for (const auto& c : t["cables"]) {
            EXPECT_EQ(c["steps"].front()["action"], "solder");
            EXPECT_EQ(c["steps"].back()["action"], "solder");
            moves += c["steps"].size() - 2;
            length += c["length"].get<double>();
            for (const auto& st : c["steps"]) {
                EXPECT_FALSE(st["label"].get<std::string>().empty());
                EXPECT_TRUE(st["at"]["face"].is_number_integer());
            }
        }
        // pogo contacts join cables; no cable goes through one
        std::size_t contacts = 0;
        for (const auto& seg : j()["nets"][n]["segments"]) contacts += seg["kind"] == "pogo" ? 1 : 0;
        EXPECT_EQ(moves + contacts, j()["nets"][n]["segments"].size());
        EXPECT_NEAR(length, j()["nets"][n]["length"].get<double>(), 1e-9);
    }
}

// Every cable to the pad under the cell has a hole there, and its step says which.
TEST_F(ExportTest, CablesToThePadUnderTheCellHaveHoles)
{
    const auto& pad = j()["components"][0]["pads"][2];
    ASSERT_EQ(pad["side"], "bottom");
    int ends = 0;
    for (const auto& t : j()["threading"])
        for (const auto& c : t["cables"])
            for (const auto& st : {c["steps"].front(), c["steps"].back()}) {
                const std::string label = st["label"];
                if (label.rfind("BT1 pad 2", 0) != 0) continue;
                ++ends;
                const std::size_t at = label.find(" in hole ");
                ASSERT_NE(at, std::string::npos) << label;
                const auto& hole = j()["holes"].at(std::stoul(label.substr(at + 9)));
                EXPECT_EQ(hole["pos"], st["at"]["pos"]);
                EXPECT_EQ(hole["face"], st["at"]["face"]);
                EXPECT_EQ(hole["net"], t["net"]);
                EXPECT_TRUE(hole["through"].get<bool>());
            }
    EXPECT_GT(ends, 0);
}

// A cable may lie over a hole it does not go through; only holes it goes through or ends in are drilled.
TEST_F(ExportTest, ThroughHolesMatchThroughSegments)
{
    const auto& out = j();
    int segments = 0;
    for (const auto& n : out["nets"])
        for (const auto& seg : n["segments"]) segments += seg["kind"] == "through" ? 1 : 0;
    ASSERT_GT(segments, 0);
    int through = 0;
    for (const auto& h : out["holes"]) {
        ASSERT_TRUE(h["through"].is_boolean());
        if (!h["through"].get<bool>()) continue;
        ++through;
        EXPECT_FALSE(h["net"].is_null());
    }
    std::set<std::string> ends;  // cables soldered in a hole of their own
    for (const auto& t : out["threading"])
        for (const auto& c : t["cables"])
            for (const auto& st : {c["steps"].front(), c["steps"].back()})
                if (st["label"].get<std::string>().find(" in hole ") != std::string::npos) ends.insert(st["label"]);
    EXPECT_EQ(through, segments + static_cast<int>(ends.size()));
}

TEST_F(ExportTest, VerificationAndStatsCopied)
{
    EXPECT_EQ(j()["verification"]["ok"], s().check.ok);
    EXPECT_NEAR(j()["stats"]["objective"].get<double>(), s().stats.objective, 1e-9);
    EXPECT_TRUE(j()["stats"]["gap"].is_number());
    EXPECT_TRUE(j()["stats"]["notes"].is_array());
}

TEST_F(ExportTest, SegmentSidesOnRunsAndPads)
{
    for (const auto& n : j()["nets"]) {
        for (const auto& seg : n["segments"]) {
            const std::string kind = seg["kind"];
            EXPECT_EQ(seg["side"].is_null(), kind == "through" || kind == "pogo") << kind;
        }
        EXPECT_GT(n["length"].get<double>(), 0.0);
    }
}

TEST_F(ExportTest, HolePathsListEveryUsedHoleInStitchOrder)
{
    for (const auto& n : j()["nets"]) {
        const std::string name = n["name"];
        std::set<int> listed;
        for (const auto& path : n["holePaths"]) {
            ASSERT_FALSE(path.empty());
            for (std::size_t k = 0; k < path.size(); ++k) {
                const int h = path[k];
                listed.insert(h);
                // neighbours in a path are one straight run apart on one face
                if (k == 0) continue;
                const auto& a = j()["holes"][path[k - 1].get<int>()];
                const auto& b = j()["holes"][h];
                if (a["face"] != b["face"]) continue;
                const double dx = a["pos"][0].get<double>() - b["pos"][0].get<double>();
                const double dy = a["pos"][1].get<double>() - b["pos"][1].get<double>();
                EXPECT_LE(std::hypot(dx, dy), chitos::params{}.maxRun + 1e-9);
            }
        }
        std::set<int> used;
        for (const auto& h : j()["holes"])
            if (h["net"] == name) used.insert(h["id"].get<int>());
        EXPECT_EQ(listed, used) << name;
    }
}

}  // namespace
