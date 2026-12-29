#include <gtest/gtest.h>

#include <algorithm>
#include <set>
#include <utility>
#include <vector>

#include "routing/milp.hpp"

namespace {

using chitos::milp_status;

TEST(Milp, KnapsackPicksTheBestItems)
{
    chitos::milp_model m;
    const int a = m.add_var(-10, 0, 1, true);
    const int b = m.add_var(-7, 0, 1, true);
    const int c = m.add_var(-4, 0, 1, true);
    EXPECT_EQ(a, 0);
    EXPECT_EQ(c, 2);
    m.add_row({{a, 5}, {b, 4}, {c, 3}}, -1e30, 8);
    const auto r = chitos::solve_milp(m);
    ASSERT_EQ(r.status, milp_status::optimal);
    EXPECT_NEAR(r.objective, -14, 1e-6);
    ASSERT_EQ(r.values.size(), 3u);
    EXPECT_NEAR(r.values[a], 1, 1e-6);
    EXPECT_NEAR(r.values[b], 0, 1e-6);
    EXPECT_NEAR(r.values[c], 1, 1e-6);
}

TEST(Milp, ContradictoryBoundsAreInfeasible)
{
    chitos::milp_model m;
    const int x = m.add_var(1, 0, 1, false);
    m.add_row({{x, 1}}, 2, 1e30);
    EXPECT_EQ(chitos::solve_milp(m).status, milp_status::infeasible);
}

TEST(Milp, ContinuousLp)
{
    chitos::milp_model m;
    const int x = m.add_var(1, 0, 1e30, false);
    const int y = m.add_var(1, 0, 1e30, false);
    m.add_row({{x, 1}, {y, 1}}, 1, 1e30);
    const auto r = chitos::solve_milp(m);
    ASSERT_EQ(r.status, milp_status::optimal);
    EXPECT_NEAR(r.objective, 1, 1e-6);
    EXPECT_NEAR(r.values[x] + r.values[y], 1, 1e-6);
}

TEST(Milp, IntegralityRoundsUp)
{
    chitos::milp_model m;
    const int x = m.add_var(1, 0, 3, true);
    m.add_row({{x, 2}}, 3, 1e30);
    const auto r = chitos::solve_milp(m);
    ASSERT_EQ(r.status, milp_status::optimal);
    EXPECT_NEAR(r.values[x], 2, 1e-6);
    EXPECT_NEAR(r.objective, 2, 1e-6);
}

TEST(Milp, NothingToDecideIsOptimal) { EXPECT_EQ(chitos::solve_milp({}).status, milp_status::optimal); }

TEST(Milp, ReportsEachBetterSolution)
{
    chitos::milp_model m;
    std::vector<std::pair<int, double>> weight;
    for (int i = 0; i < 12; ++i) weight.push_back({m.add_var(-10.0 - (i * 7) % 5, 0, 1, true), 3.0 + (i * 5) % 7});
    m.add_row(weight, -1e30, 20);
    std::vector<double> seen;
    chitos::milp_options o;
    o.on_better = [&](const chitos::milp_result& r) {
        EXPECT_EQ(r.values.size(), 12u);
        seen.push_back(r.objective);
    };
    const auto r = chitos::solve_milp(m, o);
    ASSERT_EQ(r.status, milp_status::optimal);
    ASSERT_FALSE(seen.empty());
    EXPECT_TRUE(std::is_sorted(seen.rbegin(), seen.rend()));
    EXPECT_NEAR(seen.back(), r.objective, 1e-6);
    EXPECT_LE(r.gap, 1e-4);
}

// One of the dear s and t makes the sum odd, and the start takes the dearer. The rest is there to choose from.
struct odd_sum {
    chitos::milp_model m;
    chitos::milp_options o;
    int x = m.add_var(1, 0, 3, true);
    int s = m.add_var(1000, 0, 1, true);
    int t = m.add_var(2000, 0, 1, true);
    odd_sum()
    {
        m.add_row({{x, 2}, {s, 1}, {t, 1}}, 5, 5);
        o.start = {{x, 2}, {s, 0}, {t, 1}};
        for (int i = 0; i < 1500; ++i) o.start.push_back({m.add_var(1, 0, 1, true), 0});
    }
};

TEST(Milp, StopKeepsTheStart)
{
    odd_sum p;
    p.o.stop = [] { return true; };
    p.o.nearby = true;
    const auto r = chitos::solve_milp(p.m, p.o);
    ASSERT_EQ(r.status, milp_status::feasible);
    EXPECT_NEAR(r.objective, 2002, 1e-6);
}

TEST(Milp, SearchNearbyLeavesOutWhatIsDear)
{
    odd_sum p;
    p.o.nearby = true;
    const auto near = chitos::solve_milp(p.m, p.o);
    ASSERT_EQ(near.status, milp_status::feasible);
    EXPECT_NEAR(near.objective, 2002, 1e-6);
    EXPECT_NEAR(near.gap, (2002 - 2.5) / 2002, 1e-6);  // to the bound of the whole problem

    p.o.nearby = false;
    const auto best = chitos::solve_milp(p.m, p.o);
    ASSERT_EQ(best.status, milp_status::optimal);
    EXPECT_NEAR(best.objective, 1002, 1e-6);
}

TEST(Milp, SearchNearbyMeetsTheBoundOnASmallProblem)
{
    chitos::milp_model m;
    const int x = m.add_var(1, 0, 3, true);
    const int y = m.add_var(3, 0, 3, true);
    m.add_row({{x, 1}, {y, 1}}, 2, 1e30);
    chitos::milp_options o;
    o.start = {{x, 0}, {y, 2}};
    o.nearby = true;
    const auto r = chitos::solve_milp(m, o);
    ASSERT_EQ(r.status, milp_status::optimal);
    EXPECT_NEAR(r.objective, 2, 1e-6);
    EXPECT_NEAR(r.gap, 0, 1e-9);
}

TEST(CliqueCover, CoversEveryEdgeWithCliques)
{
    // a 4-clique {0,1,2,3}, a triangle {3,4,5} and a lone edge 6-7
    const std::vector<std::pair<int, int>> edges{{0, 1}, {0, 2}, {0, 3}, {1, 2}, {1, 3}, {2, 3},
                                                 {3, 4}, {3, 5}, {4, 5}, {6, 7}};
    const auto cliques = chitos::clique_cover(8, edges);
    std::set<std::pair<int, int>> edge_set(edges.begin(), edges.end());
    std::set<std::pair<int, int>> covered;
    for (const auto& c : cliques) {
        ASSERT_GE(c.size(), 2u);
        for (std::size_t i = 0; i < c.size(); ++i)
            for (std::size_t j = i + 1; j < c.size(); ++j) {
                const std::pair<int, int> e{std::min(c[i], c[j]), std::max(c[i], c[j])};
                EXPECT_TRUE(edge_set.count(e)) << e.first << "-" << e.second << " is not an edge";
                covered.insert(e);
            }
    }
    EXPECT_EQ(covered, edge_set);
    EXPECT_EQ(cliques.size(), 3u);
}

TEST(CliqueCover, NoEdgesNoCliques)
{
    EXPECT_TRUE(chitos::clique_cover(3, {}).empty());
}

}  // namespace
