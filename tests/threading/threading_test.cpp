#include <gtest/gtest.h>

#include <vector>

#include "threading/threading.hpp"
#include "fixtures/fixtures.hpp"

namespace {

namespace fx = chitos::fixtures;
using chitos::thread_action;

std::vector<thread_action> actions(const chitos::cable_plan& c)
{
    std::vector<thread_action> out;
    for (const auto& s : c.steps) out.push_back(s.action);
    return out;
}

// pad, down a hole, under the tile, up a hole, pad: one cable soldered at both ends
TEST(PlanThreading, OneCableFollowsItsPathInOrder)
{
    fx::stitch_ids id{};
    auto pr = fx::stitch(id);
    pr.g.nodes[id.h1t].side = pr.g.nodes[id.h2t].side = chitos::layer_side::top;
    pr.g.nodes[id.h1b].side = pr.g.nodes[id.h2b].side = chitos::layer_side::bottom;
    const chitos::net_route route{"SIG", {id.pad_b, id.through2, id.bottom_run, id.through1, id.pad_a}};
    const auto plan = chitos::plan_threading(pr.g, pr.terminals[0], route);
    EXPECT_EQ(plan.net, "SIG");
    ASSERT_EQ(plan.cables.size(), 1u);
    const auto& c = plan.cables[0];
    using A = thread_action;
    EXPECT_EQ(actions(c), (std::vector<A>{A::solder, A::lay, A::pass, A::lay, A::pass, A::lay, A::solder}));
    EXPECT_EQ(c.steps.front().node, id.pa);  // starts at the net's first terminal
    EXPECT_EQ(c.steps.back().node, id.pb);
    EXPECT_EQ(c.steps[3].side, chitos::layer_side::bottom);
    EXPECT_NEAR(c.length, 5.0, 1e-12);
}

// A tree splits into one cable per pad-to-pad stretch, each starting where an earlier one ended.
TEST(PlanThreading, BranchesBecomeCablesStartingAtReachedPads)
{
    chitos::routing_graph g;
    const int a = fx::add_node(g);
    const int b = fx::add_node(g);
    const int c = fx::add_node(g);
    const int d = fx::add_node(g);
    const int h = fx::add_node(g);
    fx::add_edge(g, a, b, chitos::edge_kind::run, 1);
    fx::add_edge(g, b, h, chitos::edge_kind::run, 2);
    fx::add_edge(g, h, c, chitos::edge_kind::run, 2);
    fx::add_edge(g, b, d, chitos::edge_kind::run, 4);
    const chitos::terminal_set t{"SIG", {a, b, c, d}};
    const auto plan = chitos::plan_threading(g, t, {"SIG", {3, 2, 1, 0}});
    ASSERT_EQ(plan.cables.size(), 3u);
    EXPECT_EQ(plan.cables[0].steps.front().node, a);
    EXPECT_EQ(plan.cables[0].steps.back().node, b);
    for (std::size_t i = 1; i < plan.cables.size(); ++i) EXPECT_EQ(plan.cables[i].steps.front().node, b);
    EXPECT_NEAR(plan.cables[0].length + plan.cables[1].length + plan.cables[2].length, 9.0, 1e-12);
    // the cable to c passes h without solder
    const auto& to_c = plan.cables[1].steps.back().node == c ? plan.cables[1] : plan.cables[2];
    EXPECT_EQ(actions(to_c), (std::vector<thread_action>{thread_action::solder, thread_action::lay,
                                                          thread_action::lay, thread_action::solder}));
}

// A daisy chain: the cable in and the cable out of an LED pad are two cables soldered there.
TEST(PlanThreading, ChainSplitsAtEveryPad)
{
    chitos::routing_graph g;
    const int a = fx::add_node(g);
    const int b = fx::add_node(g);
    const int c = fx::add_node(g);
    fx::add_edge(g, a, b, chitos::edge_kind::run, 1);
    fx::add_edge(g, b, c, chitos::edge_kind::run, 1);
    const auto plan = chitos::plan_threading(g, {"SIG", {a, b, c}}, {"SIG", {0, 1}});
    ASSERT_EQ(plan.cables.size(), 2u);
    EXPECT_EQ(plan.cables[0].steps.back().node, b);
    EXPECT_EQ(plan.cables[1].steps.front().node, b);
}

// A cable never passes through a pogo pin: it is soldered to the male pin, and the next cable
// starts soldered to the female pad the pin presses on.
TEST(PlanThreading, PogoPinEndsOneCableAndItsPadStartsTheNext)
{
    chitos::routing_graph g;
    const int a = fx::add_node(g);
    const int pin_r = g.resource_count;
    const int p = fx::add_node(g, pin_r);
    const int q = fx::add_node(g, pin_r);
    const int b = fx::add_node(g);
    g.nodes[p].kind = g.nodes[q].kind = chitos::node_kind::pogo_end;
    fx::add_edge(g, a, p, chitos::edge_kind::run, 2);
    fx::add_edge(g, p, q, chitos::edge_kind::pogo, 0);
    fx::add_edge(g, q, b, chitos::edge_kind::run, 3);
    const auto plan = chitos::plan_threading(g, {"SIG", {a, b}}, {"SIG", {0, 1, 2}});
    ASSERT_EQ(plan.cables.size(), 2u);
    using A = thread_action;
    EXPECT_EQ(actions(plan.cables[0]), (std::vector<A>{A::solder, A::lay, A::solder}));
    EXPECT_EQ(plan.cables[0].steps.back().node, p);
    EXPECT_EQ(plan.cables[1].steps.front().node, q);
    EXPECT_EQ(plan.cables[1].steps.back().node, b);
    EXPECT_NEAR(plan.cables[0].length + plan.cables[1].length, 5.0, 1e-12);
}

// Both tabs of a battery holder are one pin: a cable may leave from the tab no cable has reached.
TEST(PlanThreading, CablesLeaveFromEveryPadOfAPin)
{
    chitos::routing_graph g;
    const int tab = fx::add_node(g);
    const int other_tab = fx::add_node(g, g.nodes[tab].resource);
    const int a = fx::add_node(g);
    const int b = fx::add_node(g);
    fx::add_edge(g, tab, a, chitos::edge_kind::run, 1);
    fx::add_edge(g, other_tab, b, chitos::edge_kind::run, 2);
    const auto plan = chitos::plan_threading(g, {"SIG", {tab, other_tab, a, b}}, {"SIG", {0, 1}});
    ASSERT_EQ(plan.cables.size(), 2u);
    EXPECT_EQ(plan.cables[0].steps.front().node, tab);
    EXPECT_EQ(plan.cables[1].steps.front().node, other_tab);
}

// A net that could not be joined up still lists the cables it has.
TEST(PlanThreading, UnjoinedPartsAreThreadedOneAfterAnother)
{
    chitos::routing_graph g;
    std::vector<int> t;
    for (int i = 0; i < 4; ++i) t.push_back(fx::add_node(g));
    fx::add_edge(g, t[0], t[1], chitos::edge_kind::run, 1);
    fx::add_edge(g, t[3], t[2], chitos::edge_kind::run, 1);
    const auto plan = chitos::plan_threading(g, {"SIG", t}, {"SIG", {0, 1}});
    ASSERT_EQ(plan.cables.size(), 2u);
    EXPECT_EQ(plan.cables[1].steps.front().node, t[2]);
}

TEST(PlanThreading, EmptyRouteHasNoCables)
{
    fx::stitch_ids id{};
    const auto pr = fx::stitch(id);
    EXPECT_TRUE(chitos::plan_threading(pr.g, pr.terminals[0], {"SIG", {}}).cables.empty());
}

}  // namespace
