#include <gtest/gtest.h>

#include <algorithm>
#include <array>
#include <string>
#include <vector>

#include "routing/verify.hpp"
#include "fixtures/fixtures.hpp"

namespace {

namespace fx = chitos::fixtures;

constexpr double close_tol = 0.5;

std::vector<chitos::net_route> all_edges_per_net(const fx::problem& pr,
                                                 const std::vector<std::vector<int>>& edges)
{
    std::vector<chitos::net_route> routes;
    for (std::size_t i = 0; i < pr.terminals.size(); ++i)
        routes.push_back({pr.terminals[i].net, edges[i]});
    return routes;
}

TEST(Verify, CorrectTwoNetResultIsOk)
{
    fx::crossing_ids id{};
    const auto pr = fx::crossing(id);
    const auto routes = all_edges_per_net(pr, {{id.a1m, id.mb1}, {id.a2d, id.db2}});
    const auto v = chitos::verify(pr.g, pr.terminals, routes, close_tol);
    EXPECT_TRUE(v.ok);
    EXPECT_TRUE(v.shorts.empty());
    ASSERT_EQ(v.nets.size(), 2u);
    for (const auto& n : v.nets) {
        EXPECT_TRUE(n.connected);
        EXPECT_EQ(n.terminals, 2);
        EXPECT_EQ(n.reached, 2);
    }
    EXPECT_EQ(v.nets[0].net, "PWR");
    EXPECT_EQ(v.nets[1].net, "GND");
}

TEST(Verify, SharedEdgePathIsAShort)
{
    fx::crossing_ids id{};
    const auto pr = fx::crossing(id);
    const auto routes = all_edges_per_net(pr, {{id.a1m, id.mb1}, {id.a2m, id.mb2}});
    const auto v = chitos::verify(pr.g, pr.terminals, routes, close_tol);
    EXPECT_FALSE(v.ok);
    ASSERT_EQ(v.shorts.size(), 1u);
    EXPECT_NE(v.shorts[0].find("PWR-GND short"), std::string::npos) << v.shorts[0];
}

TEST(Verify, SharedResourceWithoutSharedNodeIsAShort)
{
    const auto pr = fx::shared_hole();
    const auto routes = all_edges_per_net(pr, {{0, 1}, {2, 3}});
    const auto v = chitos::verify(pr.g, pr.terminals, routes, close_tol);
    EXPECT_FALSE(v.ok);
    ASSERT_EQ(v.shorts.size(), 1u);
    EXPECT_NE(v.shorts[0].find("PWR-GND short"), std::string::npos) << v.shorts[0];
    ASSERT_EQ(v.nets.size(), 2u);
    EXPECT_TRUE(v.nets[0].connected);
    EXPECT_TRUE(v.nets[1].connected);
}

TEST(Verify, RemovedEdgeIsAnOpen)
{
    fx::crossing_ids id{};
    const auto pr = fx::crossing(id);
    const auto routes = all_edges_per_net(pr, {{id.a1m, id.mb1}, {id.a2d}});
    const auto v = chitos::verify(pr.g, pr.terminals, routes, close_tol);
    EXPECT_FALSE(v.ok);
    EXPECT_TRUE(v.shorts.empty());
    ASSERT_EQ(v.nets.size(), 2u);
    EXPECT_TRUE(v.nets[0].connected);
    EXPECT_FALSE(v.nets[1].connected);
    EXPECT_LT(v.nets[1].reached, v.nets[1].terminals);
    EXPECT_EQ(v.nets[1].reached, 1);
    EXPECT_FALSE(v.messages.empty());
}

TEST(Verify, CountsFromTheLargestGroupOfPads)
{
    fx::star_ids id{};
    const auto pr = fx::star(id);
    const auto v = chitos::verify(pr.g, pr.terminals, all_edges_per_net(pr, {{1, 2}}), close_tol);
    EXPECT_FALSE(v.ok);
    ASSERT_EQ(v.nets.size(), 1u);
    EXPECT_FALSE(v.nets[0].connected);
    EXPECT_EQ(v.nets[0].reached, 2);
    const auto unreached = std::count_if(v.messages.begin(), v.messages.end(), [](const std::string& m) { return m.ends_with(" not reached"); });
    EXPECT_EQ(unreached, 1);
}

TEST(Verify, FarPogoDoesNotConduct)
{
    const auto pr = fx::pogo_pair(5.0);
    const auto v = chitos::verify(pr.g, pr.terminals, all_edges_per_net(pr, {{0}}), close_tol);
    EXPECT_FALSE(v.ok);
    ASSERT_EQ(v.nets.size(), 1u);
    EXPECT_FALSE(v.nets[0].connected);
    EXPECT_EQ(v.nets[0].reached, 1);
}

TEST(Verify, ClosePogoConducts)
{
    const auto pr = fx::pogo_pair(0.1);
    const auto v = chitos::verify(pr.g, pr.terminals, all_edges_per_net(pr, {{0}}), close_tol);
    EXPECT_TRUE(v.ok);
    ASSERT_EQ(v.nets.size(), 1u);
    EXPECT_TRUE(v.nets[0].connected);
}

TEST(Verify, NoNetsIsOk)
{
    const auto v = chitos::verify(chitos::routing_graph{}, {}, {}, close_tol);
    EXPECT_TRUE(v.ok);
    EXPECT_TRUE(v.nets.empty());
}

TEST(Verify, CableBendingAtAHoleMustGoThrough)
{
    fx::stitch_ids id{};
    const auto pr = fx::stitch(id);
    EXPECT_TRUE(chitos::verify(pr.g, pr.terminals, all_edges_per_net(pr, {{id.direct}}), close_tol).ok);
    const auto through = all_edges_per_net(pr, {{id.pad_a, id.through1, id.bottom_run, id.through2, id.pad_b}});
    EXPECT_TRUE(chitos::verify(pr.g, pr.terminals, through, close_tol).ok);

    const auto bent = all_edges_per_net(pr, {{id.pad_a, id.top_run, id.pad_b}});
    const auto v = chitos::verify(pr.g, pr.terminals, bent, close_tol);
    EXPECT_FALSE(v.ok);
    EXPECT_TRUE(v.nets[0].connected);
    ASSERT_FALSE(v.messages.empty());
    EXPECT_NE(v.messages[0].find("does not go through"), std::string::npos) << v.messages[0];
}

TEST(Verify, PadReachedFromTheUndersideIsRejected)
{
    fx::stitch_ids id{};
    auto pr = fx::stitch(id);
    pr.g.edges[id.pad_b].side = chitos::layer_side::bottom;
    const auto routes = all_edges_per_net(pr, {{id.pad_a, id.through1, id.bottom_run, id.through2, id.pad_b}});
    const auto v = chitos::verify(pr.g, pr.terminals, routes, close_tol);
    EXPECT_FALSE(v.ok);
    ASSERT_FALSE(v.messages.empty());
    EXPECT_NE(v.messages[0].find("top"), std::string::npos) << v.messages[0];
}

// Both holes belong to one cable; the drill still needs its web between them.
TEST(Verify, HolesTooCloseOnOneTileAreRejected)
{
    fx::stitch_ids id{};
    auto pr = fx::stitch(id);
    const chitos::params p;
    for (const int v : {id.h1t, id.h1b, id.h2t, id.h2b}) pr.g.nodes[v].kind = chitos::node_kind::hole;
    const auto routes = all_edges_per_net(pr, {{id.pad_a, id.through1, id.bottom_run, id.through2, id.pad_b}});
    const auto holes_apart = [&](double d) {
        for (const int v : {id.h2t, id.h2b}) pr.g.nodes[v].pos = pr.g.nodes[id.h1t].pos + chitos::vec2(d, 0);
        return chitos::verify(pr.g, pr.terminals, routes, close_tol, p);
    };
    EXPECT_TRUE(holes_apart(p.wire_pitch()).ok);
    const auto v = holes_apart(p.wire_pitch() - 0.01);
    EXPECT_FALSE(v.ok);
    ASSERT_FALSE(v.messages.empty());
    EXPECT_NE(v.messages[0].find("apart"), std::string::npos) << v.messages[0];
}

TEST(Verify, HoleTooCloseToAPadsOwnHoleIsRejected)
{
    fx::stitch_ids id{};
    auto pr = fx::stitch(id);
    const chitos::params p;
    for (const int v : {id.h1t, id.h1b, id.h2t, id.h2b}) pr.g.nodes[v].kind = chitos::node_kind::hole;
    for (const int v : {id.h2t, id.h2b}) pr.g.nodes[v].pos = pr.g.nodes[id.h1t].pos + chitos::vec2(20, 0);
    const auto routes = all_edges_per_net(pr, {{id.pad_a, id.through1, id.bottom_run, id.through2, id.pad_b}});
    chitos::node& pad = pr.g.nodes[pr.terminals[0].nodes[0]];
    pad.pos = pr.g.nodes[id.h1t].pos + chitos::vec2(0, p.wire_pitch() - 0.01);
    EXPECT_TRUE(chitos::verify(pr.g, pr.terminals, routes, close_tol, p).ok);
    pad.drilled = true;
    EXPECT_FALSE(chitos::verify(pr.g, pr.terminals, routes, close_tol, p).ok);
}

// A pogo pin sits on the inner side, so its lead reaches it from underneath.
TEST(Verify, PinLeadFromTheUndersideIsAccepted)
{
    fx::stitch_ids id{};
    auto pr = fx::stitch(id);
    pr.g.nodes[id.pb].kind = chitos::node_kind::pogo_end;
    pr.g.nodes[id.pb].side = chitos::layer_side::bottom;
    pr.g.edges.push_back({id.h1b, id.pb, chitos::edge_kind::pad, chitos::layer_side::bottom, 1});
    const int lead = static_cast<int>(pr.g.edges.size()) - 1;
    const auto routes = all_edges_per_net(pr, {{id.pad_a, id.through1, lead}});
    const auto v = chitos::verify(pr.g, pr.terminals, routes, close_tol);
    EXPECT_TRUE(v.ok) << (v.messages.empty() ? "" : v.messages[0]);
}

// Cable splits at c, a hole: no solder point there.
TEST(Verify, CableSplittingAwayFromAPadIsRejected)
{
    fx::star_ids id{};
    const auto pr = fx::star(id);
    std::vector<int> star;
    for (int e = 0; e < 3; ++e) star.push_back(e);  // c-t0, c-t1, c-t2
    const auto v = chitos::verify(pr.g, pr.terminals, {{"SIG", star}}, close_tol);
    EXPECT_FALSE(v.ok);
}

TEST(Verify, PadOverItsCableLimitIsRejected)
{
    fx::problem pr;
    auto& g = pr.g;
    std::vector<int> t;
    for (int i = 0; i < 4; ++i) {
        t.push_back(fx::add_node(g));
        g.nodes.back().kind = chitos::node_kind::pad;
    }
    std::vector<int> edges;
    for (int i = 1; i < 4; ++i) edges.push_back(fx::add_edge(g, t[0], t[i], chitos::edge_kind::run, 1));
    pr.terminals = {{"SIG", t}};
    g.nodes[t[0]].cable_limit = 2;
    EXPECT_FALSE(chitos::verify(g, pr.terminals, {{"SIG", edges}}, close_tol).ok);
    g.nodes[t[0]].cable_limit = 3;
    EXPECT_TRUE(chitos::verify(g, pr.terminals, {{"SIG", edges}}, close_tol).ok);
}

// PWR and GND laid along the same line on one face: one cable on top of the other.
TEST(Verify, CablesOfTwoNetsLyingTogetherAreRejected)
{
    fx::problem pr;
    auto& g = pr.g;
    const auto at = [&](double x, double y) {
        const int v = fx::add_node(g);
        g.nodes[v].face = 0;
        g.nodes[v].side = chitos::layer_side::top;
        g.nodes[v].pos = {x, y};
        return v;
    };
    const int a0 = at(0, 0);
    const int a1 = at(30, 0);
    const int b0 = at(5, 0.4);
    const int b1 = at(35, 0.4);
    const int c0 = at(5, 5);
    const int c1 = at(35, 5);
    const int ea = fx::add_edge(g, a0, a1, chitos::edge_kind::run, 30);
    const int eb = fx::add_edge(g, b0, b1, chitos::edge_kind::run, 30);
    const int ec = fx::add_edge(g, c0, c1, chitos::edge_kind::run, 30);
    for (const int e : {ea, eb, ec}) g.edges[e].side = chitos::layer_side::top;
    pr.terminals = {{"PWR", {a0, a1}}, {"GND", {b0, b1}}};
    EXPECT_FALSE(chitos::verify(g, pr.terminals, {{"PWR", {ea}}, {"GND", {eb}}}, close_tol).ok);
    pr.terminals[1] = {"GND", {c0, c1}};
    EXPECT_TRUE(chitos::verify(g, pr.terminals, {{"PWR", {ea}}, {"GND", {ec}}}, close_tol).ok);
}

// A pogo pin locks the cable the way a hole does: a cable that runs to a pin crosses on it.
TEST(Verify, CableBendingAtAPogoPinMustCrossOnIt)
{
    fx::problem pr;
    auto& g = pr.g;
    const int a = fx::add_node(g);
    const int pin = fx::add_node(g);
    const int pad = fx::add_node(g, -1, chitos::vec3::Zero());
    const int b = fx::add_node(g);
    g.nodes[pin].kind = g.nodes[pad].kind = chitos::node_kind::pogo_end;
    g.nodes[pad].resource = g.nodes[pin].resource;
    const int run_a = fx::add_edge(g, a, pin, chitos::edge_kind::run, 5);
    const int run_b = fx::add_edge(g, pin, b, chitos::edge_kind::run, 5);
    const int pogo = fx::add_edge(g, pin, pad, chitos::edge_kind::pogo, 0);
    const int run_c = fx::add_edge(g, pad, b, chitos::edge_kind::run, 5);
    for (auto& e : g.edges) e.side = e.kind == chitos::edge_kind::pogo ? chitos::layer_side::none : chitos::layer_side::bottom;
    pr.terminals = {{"PWR", {a, b}}};

    const auto bent = chitos::verify(pr.g, pr.terminals, all_edges_per_net(pr, {{run_a, run_b}}), close_tol);
    EXPECT_FALSE(bent.ok);
    const auto crossed = chitos::verify(pr.g, pr.terminals, all_edges_per_net(pr, {{run_a, pogo, run_c}}), close_tol);
    EXPECT_TRUE(crossed.ok) << (crossed.messages.empty() ? "" : crossed.messages[0]);
}

// Cables a and b on one side of a tile, first as two nets, then as one.
bool side_by_side_ok(const std::array<chitos::vec2, 2>& a, const std::array<chitos::vec2, 2>& b,
                     chitos::node_kind end = chitos::node_kind::pad)
{
    fx::problem pr;
    auto& g = pr.g;
    std::vector<int> ids;
    for (const auto& pos : {a[0], a[1], b[0], b[1]}) {
        ids.push_back(fx::add_node(g));
        g.nodes.back().pos = pos;
        g.nodes.back().kind = end;
        g.nodes.back().side = chitos::layer_side::top;
    }
    const int ea = fx::add_edge(g, ids[0], ids[1], chitos::edge_kind::run, 1);
    const int eb = fx::add_edge(g, ids[2], ids[3], chitos::edge_kind::run, 1);
    for (auto& e : g.edges) e.side = chitos::layer_side::top;
    const auto clear = [&](const std::vector<chitos::terminal_set>& nets, const std::vector<chitos::net_route>& routes) {
        const auto v = chitos::verify(g, nets, routes, close_tol);
        return std::none_of(v.messages.begin(), v.messages.end(),
                            [](const std::string& m) { return m.find("cross or touch") != std::string::npos; });
    };
    const bool two = clear({{"PWR", {ids[0], ids[1]}}, {"GND", {ids[2], ids[3]}}}, {{"PWR", {ea}}, {"GND", {eb}}});
    EXPECT_EQ(two, clear({{"PWR", ids}}, {{"PWR", {ea, eb}}}));
    return two;
}

TEST(Verify, CablesCrossingOnOneSideAreRejected)
{
    EXPECT_FALSE(side_by_side_ok({{{0, 0}, {20, 0}}}, {{{10, -10}, {10, 10}}}));
}

TEST(Verify, CablesCloserThanOneCableAreRejected)
{
    EXPECT_FALSE(side_by_side_ok({{{0, 0}, {20, 0}}}, {{{10, 1.4}, {10, 10}}}));
    EXPECT_TRUE(side_by_side_ok({{{0, 0}, {20, 0}}}, {{{10, 1.6}, {10, 10}}}));
}

// Pins 2.54 apart, cables arriving from opposite sides.
TEST(Verify, CablesPassingAtNeighbouringPogoPinsAreRejected)
{
    EXPECT_FALSE(side_by_side_ok({{{46.02, 12.39}, {41.88, 25.38}}}, {{{39.47, 29.88}, {43.15, 23.18}}},
                                 chitos::node_kind::pogo_end));
}

TEST(Verify, CablesMayMeetAtAPadButNotLieOnEachOther)
{
    EXPECT_TRUE(side_by_side_ok({{{0, 0}, {20, 0}}}, {{{0, 0}, {15, 15}}}));
    EXPECT_FALSE(side_by_side_ok({{{0, 0}, {20, 0}}}, {{{0, 0}, {20, 2}}}));
}

}  // namespace
