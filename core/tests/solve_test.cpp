#include <gtest/gtest.h>

#include <algorithm>
#include <map>
#include <set>
#include <string>
#include <vector>

#include "chitos/placement.hpp"
#include "chitos/solve.hpp"
#include "designs.hpp"

namespace {

using chitos::testing::solved;

const char* const designs[] = {"tetra", "tetra_five_pin", "cube", "three_net"};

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
    EXPECT_LE(*s.stats.gap, s.b.params.milpGap + 1e-9);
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

TEST_P(SolvedDesign, OneHousingPerJoint)
{
    std::set<int> joints;
    for (const int c : chitos::connectors_used(s))
        EXPECT_TRUE(joints.insert(s.b.connectors[c].seam).second) << "joint " << s.b.connectors[c].seam;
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

// Costs proven optimal with milpGap 0; a change that loses good candidates or rules out good routings shows here.
TEST(Solve, CostsStayNearTheBest)
{
    const std::map<std::string, double> best{{"tetra", 1414.71}, {"cube", 2596.65}, {"three_net", 769.45}};
    for (const auto& [name, cost] : best) {
        const chitos::solution& s = solved(name);
        EXPECT_LE(s.stats.objective, cost * (1 + s.b.params.milpGap) + 0.01) << name;
    }
}

// Every better routing handed out on the way is one a user could build.
TEST(Solve, BetterRoutingsAreCompleteAndGetCheaper)
{
    std::vector<double> costs;
    const auto last = chitos::solve(chitos::testing::design_board("three_net"), [&](const chitos::solution& s) {
        EXPECT_TRUE(s.check.ok);
        EXPECT_EQ(s.routes.size(), 4u);
        EXPECT_TRUE(s.stats.gap.has_value());
        costs.push_back(s.stats.objective);
    });
    ASSERT_FALSE(costs.empty());
    EXPECT_TRUE(std::is_sorted(costs.rbegin(), costs.rend()));
    EXPECT_GE(costs.back(), last.stats.objective - 1e-6);
}

// Two cables cannot both leave a pad that takes one: the router keeps what fits and names what does not.
TEST(Solve, CrowdedPadIsNamed)
{
    auto b = chitos::testing::design_board("three_net");
    for (auto& n : b.graph.nodes)
        if (n.kind == chitos::node_kind::pad) n.cable_limit = 1;
    const auto s = chitos::solve(b);
    EXPECT_FALSE(s.check.ok);
    ASSERT_FALSE(s.check.messages.empty());
    EXPECT_NE(s.check.messages[0].find("no room for a cable to"), std::string::npos) << s.check.messages[0];
    EXPECT_FALSE(s.b.holes.empty());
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

}  // namespace
