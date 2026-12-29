#include <gtest/gtest.h>

#include <algorithm>
#include <set>
#include <string>
#include <utility>
#include <vector>

#include "routing/greedy.hpp"
#include "routing/placement.hpp"
#include "routing/solve.hpp"
#include "fixtures/designs.hpp"

namespace {

using chitos::greedy_routing;

struct quick_design {
    chitos::board b;
    std::vector<chitos::offered_cable> offered = chitos::offer_cables(b);
    chitos::clash_table clashes = chitos::find_clashes(b, offered);

    explicit quick_design(const std::string& name) : b{chitos::testing::design_board(name)} {}

    greedy_routing route(int runs, const greedy_routing& from = {}, const std::vector<chitos::net_pin>& lost = {}) const
    {
        return chitos::route_greedily(b, offered, clashes, lost, runs, from);
    }

    chitos::verification check(const greedy_routing& r) const
    {
        chitos::board routed = b;
        const auto routes = chitos::apply_selection(routed, chitos::complete_selection(b, offered, r.cables, r.pogo_use, r.cost));
        return chitos::check_routes(routed, routes);
    }
};

std::pair<std::size_t, double> cost(const greedy_routing& r) { return {r.skipped.size(), r.cost}; }

TEST(Greedy, ClashTableHoldsEveryPairThatClashes)
{
    const quick_design d{"tetra"};
    const int cables = static_cast<int>(d.offered.size());
    std::vector<std::vector<int>> blocked(d.b.connectors.size());
    std::size_t pairs = 0;
    for (int i = 0; i < cables; ++i) {
        const chitos::cable_candidate& x = d.offered[i].cable;
        std::vector<int> rivals;
        for (int j = 0; j < cables; ++j) {
            const chitos::cable_candidate& y = d.offered[j].cable;
            if (i != j && x.face == y.face && chitos::cables_clash(x, y, d.b.params)) rivals.push_back(j);
        }
        EXPECT_EQ(d.clashes.cables[i], rivals) << i;
        pairs += rivals.size();
        for (const int c : d.clashes.connectors[i]) {
            EXPECT_TRUE(chitos::fouls_housing(d.b, x, d.b.connectors[c])) << i << " and connector " << c;
            blocked[c].push_back(i);
        }
    }
    EXPECT_GT(pairs, 0u);
    EXPECT_EQ(d.clashes.blocked, blocked);
}

TEST(Greedy, RoutesALampByItself)
{
    const quick_design d{"house_lamp"};
    const auto r = d.route(0);
    EXPECT_TRUE(r.skipped.empty());
    EXPECT_EQ(d.check(r).messages, std::vector<std::string>{});
}

TEST(Greedy, WhatIsRoutedKeepsEveryRule)
{
    const quick_design d{"three_net"};
    const auto r = d.route(1);
    ASSERT_FALSE(r.skipped.empty());
    const auto check = d.check(r);
    EXPECT_TRUE(check.shorts.empty());
    for (const std::string& m : check.messages)
        EXPECT_TRUE(m.ends_with(" not reached") || m.find(": no connectors join tile ") != std::string::npos) << m;
}

TEST(Greedy, RivalConnectorsAreNotUsedTogether)
{
    quick_design d{"tetra"};
    const int connectors = static_cast<int>(d.b.connectors.size());
    for (int c = 0; c < connectors; ++c)
        for (int other = 0; other < connectors; ++other)
            if (other != c) d.clashes.rivals[c].push_back(other);
    std::set<int> used;
    for (const auto& [q, n] : d.route(0).pogo_use) used.insert(d.b.pogos[q].connector);
    EXPECT_EQ(used.size(), 1u);
}

TEST(Greedy, SameInputSameRouting)
{
    const quick_design d{"church_lamp"};
    const auto a = d.route(0);
    const auto b = d.route(0);
    EXPECT_EQ(a.cables, b.cables);
    EXPECT_EQ(a.pogo_use, b.pogo_use);
}

TEST(Greedy, NeverWorseThanTheRoutingItStartsFrom)
{
    const quick_design d{"octahedron_lamp"};
    const auto first = d.route(0);
    EXPECT_LE(cost(d.route(0, first)), cost(first));
}

TEST(Greedy, NothingToJoinWithoutNets)
{
    nlohmann::json j = chitos::testing::design_json("tetra");
    j["nets"] = j["pads"] = nlohmann::json::array();
    const auto s = chitos::solve(chitos::build_board(chitos::parse_design(j), chitos::testing::fab_library()));
    EXPECT_TRUE(s.check.ok);
    EXPECT_EQ(s.stats.objective, 0);
}

TEST(Greedy, LostPinsAreNotAskedFor)
{
    const quick_design d{"tetra"};
    const int net = 0;
    const int pin = d.b.graph.nodes[d.b.terminals[net].nodes.back()].resource;
    const auto r = d.route(0, {}, {{net, pin}});
    EXPECT_EQ(std::count(r.skipped.begin(), r.skipped.end(), chitos::net_pin{net, pin}), 0);
    for (const int i : r.cables)
        for (const int v : {d.offered[i].cable.from, d.offered[i].cable.to}) EXPECT_NE(d.b.graph.nodes[v].resource, pin);
}

}  // namespace
