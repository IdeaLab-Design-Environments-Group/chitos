#include <gtest/gtest.h>

#include <algorithm>
#include <map>
#include <random>
#include <set>
#include <vector>

#include "routing/joint_plan.hpp"
#include "routing/select.hpp"
#include "fixtures/designs.hpp"

namespace {

std::vector<std::vector<int>> plans(const chitos::board& b, const std::vector<std::vector<int>>& rivals)
{
    std::mt19937 random{1};
    std::vector<std::vector<int>> out;
    for (const auto& [_, alike] : chitos::joint_plans(b, rivals, {}, random)) out.insert(out.end(), alike.begin(), alike.end());
    return out;
}

std::vector<std::vector<int>> plans(const chitos::board& b) { return plans(b, chitos::find_clashes(b, {}).rivals); }

// Per tile, the joints of a plan at it.
std::map<int, int> joints_at(const chitos::board& b, const std::vector<int>& plan)
{
    std::map<int, int> out;
    for (const int j : plan) {
        const auto c = std::find_if(b.connectors.begin(), b.connectors.end(), [&](const auto& x) { return x.seam == j; });
        ++out[c->pin_face];
        ++out[c->pad_face];
    }
    return out;
}

// Every LED pad takes two cables, so both nets are lines from tile to tile.
TEST(JointPlan, PadsWithTwoCablesMakeAChain)
{
    const auto b = chitos::testing::design_board("hexagonal_pyramid");
    const auto all = plans(b);
    ASSERT_FALSE(all.empty());
    for (const auto& plan : all) {
        const auto at = joints_at(b, plan);
        EXPECT_EQ(at.size(), b.net.faces.size());
        EXPECT_EQ(plan.size(), b.net.faces.size() - 1);
        for (const auto& [tile, joints] : at) EXPECT_LE(joints, 2) << "tile " << tile;
    }
}

TEST(JointPlan, PlansDiffer)
{
    const auto all = plans(chitos::testing::design_board("tetra"));
    std::set<std::set<int>> kinds;
    for (const auto& plan : all) kinds.insert({plan.begin(), plan.end()});
    EXPECT_GT(kinds.size(), 1u);
    EXPECT_EQ(kinds.size(), all.size());
}

TEST(JointPlan, CountsHowOftenNetsCross)
{
    const auto b = chitos::testing::design_board("three_net");
    std::mt19937 random{1};
    const auto all = chitos::joint_plans(b, chitos::find_clashes(b, {}).rivals, {}, random);
    ASSERT_FALSE(all.empty());
    for (const auto& [crossings, alike] : all)
        for (const auto& plan : alike) {
            int counted = 0;
            for (const int cut : plan) {
                std::set<int> side{std::find_if(b.connectors.begin(), b.connectors.end(), [&](const auto& c) { return c.seam == cut; })->pin_face};
                for (std::size_t round = 0; round < plan.size(); ++round)
                    for (const auto& c : b.connectors)
                        if (c.seam != cut && std::count(plan.begin(), plan.end(), c.seam) > 0 && side.count(c.pin_face) != side.count(c.pad_face))
                            side.insert({c.pin_face, c.pad_face});
                for (const auto& net : b.terminals) {
                    const auto here = std::count_if(net.nodes.begin(), net.nodes.end(), [&](int v) { return side.count(b.graph.nodes[v].face) > 0; });
                    if (here > 0 && here < static_cast<long>(net.nodes.size())) ++counted;
                }
            }
            EXPECT_EQ(counted, crossings);
        }
}

TEST(JointPlan, ConnectorsThatRuleEachOtherOutMakeNone)
{
    const auto b = chitos::testing::design_board("tetra");
    std::vector<std::vector<int>> rivals(b.connectors.size());
    for (int c = 0; c < static_cast<int>(rivals.size()); ++c)
        for (int d = 0; d < static_cast<int>(rivals.size()); ++d)
            if (c != d) rivals[c].push_back(d);
    EXPECT_TRUE(plans(b, rivals).empty());
}

}  // namespace
