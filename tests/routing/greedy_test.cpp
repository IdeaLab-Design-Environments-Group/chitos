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
        chitos::selection s;
        for (const int i : r.cables) {
            s.cables.push_back(offered[i].cable);
            s.cable_net.push_back(offered[i].net);
        }
        std::set<int> used;
        for (const auto& [q, n] : r.pogo_use) used.insert(b.pogos[q].connector);
        s.connectors.assign(used.begin(), used.end());
        s.pogo_use = r.pogo_use;
        chitos::board routed = b;
        const auto routes = chitos::apply_selection(routed, s);
        return chitos::check_routes(routed, routes);
    }
};

std::pair<std::size_t, double> cost(const greedy_routing& r) { return {r.skipped.size(), r.cost}; }

TEST(Greedy, ClashesAreTheSameFromBothSides)
{
    const quick_design d{"tetra"};
    std::size_t pairs = 0;
    for (int i = 0; i < static_cast<int>(d.offered.size()); ++i) {
        for (const int j : d.clashes.cables[i]) {
            const auto& back = d.clashes.cables[j];
            EXPECT_NE(std::find(back.begin(), back.end(), i), back.end()) << i << " and " << j;
            EXPECT_TRUE(chitos::cables_clash(d.offered[i].cable, d.offered[j].cable, d.b.params));
            ++pairs;
        }
        for (const int c : d.clashes.connectors[i]) {
            const auto& blocked = d.clashes.blocked[c];
            EXPECT_NE(std::find(blocked.begin(), blocked.end(), i), blocked.end()) << i << " and connector " << c;
        }
    }
    EXPECT_GT(pairs, 0u);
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
