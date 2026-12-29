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

// Only the dear s makes the odd sum, and the quick searches leave dear variables out.
struct odd_sum {
    chitos::milp_model m;
    int x = m.add_var(1, 0, 3, true);
    int y = m.add_var(2, 0, 3, true);
    int s = m.add_var(1000, 0, 1, true);
    odd_sum() { m.add_row({{x, 2}, {y, 2}, {s, 1}}, 5, 5); }
};

TEST(Milp, StartIsAskedForWhereTheQuickSearchesFindNothing)
{
    const odd_sum p;
    int asked = 0;
    chitos::milp_options o;
    o.start = [&] {
        ++asked;
        return std::vector<std::pair<int, double>>{{p.x, 0}, {p.y, 2}, {p.s, 1}};
    };
    o.good_enough = [](const chitos::milp_result&) { return true; };
    const auto r = chitos::solve_milp(p.m, o);
    EXPECT_EQ(asked, 1);
    ASSERT_EQ(r.status, milp_status::feasible);
    EXPECT_NEAR(r.objective, 1004, 1e-6);
}

TEST(Milp, PartsImproveTheStart)
{
    const odd_sum p;
    std::vector<double> seen;
    chitos::milp_options o;
    o.start = [&] { return std::vector<std::pair<int, double>>{{p.x, 0}, {p.y, 2}, {p.s, 1}}; };
    o.parts = {{p.s}, {p.x, p.y}};
    o.good_enough = [](const chitos::milp_result& r) { return r.objective < 1003; };
    o.on_better = [&](const chitos::milp_result& r) { seen.push_back(r.objective); };
    const auto r = chitos::solve_milp(p.m, o);
    ASSERT_EQ(r.status, milp_status::feasible);  // the full search would say optimal
    EXPECT_NEAR(r.objective, 1002, 1e-6);
    ASSERT_FALSE(seen.empty());
    EXPECT_NEAR(seen.back(), 1002, 1e-6);
}

TEST(Milp, StopKeepsTheBestSoFar)
{
    const odd_sum p;
    bool started = false;
    chitos::milp_options o;
    o.start = [&] {
        started = true;
        return std::vector<std::pair<int, double>>{{p.x, 0}, {p.y, 2}, {p.s, 1}};
    };
    o.stop = [&] { return started; };
    const auto r = chitos::solve_milp(p.m, o);
    ASSERT_EQ(r.status, milp_status::feasible);
    EXPECT_NEAR(r.objective, 1004, 1e-6);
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
