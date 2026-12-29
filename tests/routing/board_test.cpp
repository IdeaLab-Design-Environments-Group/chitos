#include <gtest/gtest.h>

#include <cmath>
#include <map>
#include <set>
#include <string>

#include "routing/board.hpp"
#include "mesh/mesh.hpp"
#include "routing/solve.hpp"
#include "fixtures/designs.hpp"
#include "fixtures/mesh_fixtures.hpp"

namespace {

using chitos::edge_kind;
using chitos::layer_side;
using chitos::node_kind;
using chitos::testing::design_board;
using chitos::testing::design_json;
using chitos::testing::fab_library;
using chitos::testing::pad_called;
using chitos::testing::part_called;

const chitos::board& tetra()
{
    static const chitos::board b = design_board("tetra");
    return b;
}

// A pin's tail passes through the tile, so its cable is soldered on the outer side.
TEST(Board, PogoTailsAreSolderedOnTop)
{
    const auto& b = tetra();
    ASSERT_FALSE(b.pogos.empty());
    for (std::size_t q = 0; q < b.pogos.size(); ++q)
        for (const int v : {b.pogo_pin_nodes[q], b.pogo_pad_nodes[q]})
            EXPECT_EQ(b.graph.nodes[v].side, layer_side::top) << "pair " << q;
}

TEST(Board, PlacesPartsWhereTheDesignSays)
{
    const auto j = design_json("tetra");
    ASSERT_EQ(tetra().parts.size(), j["parts"].size());
    for (const auto& in : j["parts"]) {
        const auto& pt = part_called(tetra(), in["id"]);
        EXPECT_EQ(pt.face, in["tile"].get<int>());
        EXPECT_NEAR(pt.pos.x(), in["pos"][0].get<double>(), 1e-12);
        const double turn = in["rot"].get<double>() * M_PI / 180;
        EXPECT_NEAR(pt.axis.x(), std::cos(turn), 1e-9);
        EXPECT_NEAR(pt.axis.y(), std::sin(turn), 1e-9);
    }
}

// Footprint x runs along the part's axis and y to its left, seen from the top.
TEST(Board, PadsTurnWithTheirPart)
{
    const auto& led = part_called(tetra(), "D00");
    EXPECT_LT((pad_called(led, "2").pos - (led.pos + 1.7 * led.axis)).norm(), 1e-9);
    EXPECT_LT((pad_called(led, "1").pos - (led.pos - 1.7 * led.axis)).norm(), 1e-9);
    EXPECT_NEAR(pad_called(led, "2").size.x(), 1.4, 1e-9);
    EXPECT_LT((pad_called(led, "2").out - led.axis).norm(), 1e-9);
}

// Its courtyard is not centred on the origin of the slide switch.
TEST(Board, CourtyardCentreTurnsWithThePart)
{
    const auto b = design_board("three_net");
    for (const auto& pt : b.parts) {
        chitos::vec2 lo = pt.courtyard.front();
        chitos::vec2 hi = lo;
        const auto local = [&](const chitos::vec2& v) {
            const chitos::vec2 d = v - pt.pos;
            return chitos::vec2(d.dot(pt.axis), -d.x() * pt.axis.y() + d.y() * pt.axis.x());
        };
        lo = hi = local(lo);
        for (const auto& c : pt.courtyard) {
            lo = lo.cwiseMin(local(c));
            hi = hi.cwiseMax(local(c));
        }
        EXPECT_LT((local(pt.centre) - (lo + hi) / 2).norm(), 1e-9) << pt.id;
        EXPECT_LT((pt.size - (hi - lo)).norm(), 1e-9) << pt.id;
    }
}

// The - pad lies under the cell, so its one cable comes up through the tile from underneath.
TEST(Board, PadUnderTheCellIsReachedFromUnderneath)
{
    const auto& holder = part_called(tetra(), "BT1");
    ASSERT_TRUE(holder.cell.has_value());
    for (std::size_t i = 0; i < holder.pads.size(); ++i) {
        const auto& n = tetra().graph.nodes[holder.pad_nodes[i].front()];
        const bool minus = holder.pads[i].name == "2";
        EXPECT_EQ(n.side, minus ? layer_side::bottom : layer_side::top);
        EXPECT_EQ(n.cable_limit, minus ? 1 : 3);
        EXPECT_EQ(n.drilled, minus);
        EXPECT_EQ(holder.pad_nodes[i].size(), minus ? 2u : 1u);
    }
}

TEST(Board, LandingsUnderAPartLeaveRoomForTheirHoles)
{
    const chitos::params p;
    chitos::part pt;
    pt.axis = chitos::vec2(1, 1).normalized();
    chitos::part_pad pad;
    pad.pos = {10, 10};
    const double r = p.hole_diameter() / 2;
    pad.size = {2 * r, p.wire_pitch() + 2 * r + 1e-9};
    const auto two = chitos::pad_landings(pt, pad, p);
    ASSERT_EQ(two.size(), 2u);
    EXPECT_GE((two[0] - two[1]).norm(), p.wire_pitch() - 1e-9);
    const auto outline = chitos::counter_clockwise(chitos::pad_outline(pt, pad));
    for (const auto& at : two) EXPECT_TRUE(chitos::well_inside(outline, at, r - 1e-9));

    const auto only = [&](const chitos::part_pad& q) {
        const auto one = chitos::pad_landings(pt, q, p);
        return one.size() == 1 && one[0] == q.pos;
    };
    auto smaller = pad;
    smaller.size.y() -= 0.01;
    EXPECT_TRUE(only(smaller));
    auto leg = pad;
    leg.leg = true;
    EXPECT_TRUE(only(leg));
    auto beside = pad;
    beside.out = {1, 0};
    EXPECT_TRUE(only(beside));
}

// Both landings are the part's one pin, and the net may end at either.
TEST(Board, LandingsOfAPadAreOnePin)
{
    const auto& holder = part_called(tetra(), "BT1");
    for (std::size_t i = 0; i < holder.pads.size(); ++i) {
        if (holder.pads[i].name != "2") continue;
        const auto& nodes = tetra().graph.nodes;
        const auto& at = holder.pad_nodes[i];
        ASSERT_EQ(at.size(), 2u);
        EXPECT_EQ(nodes[at[0]].resource, nodes[at[1]].resource);
        const auto& ends = tetra().terminals[holder.pads[i].net].nodes;
        for (const int v : at) EXPECT_EQ(std::count(ends.begin(), ends.end(), v), 1);
    }
}

TEST(Board, SmallPadsTakeACableInAndOneOut)
{
    for (const auto& at : part_called(tetra(), "D00").pad_nodes) EXPECT_EQ(tetra().graph.nodes[at.front()].cable_limit, 2);
}

TEST(Board, LegsAreSolderedFromUnderneath)
{
    auto j = design_json("three_net");
    for (auto& p : j["parts"])
        if (p["id"] == "R1") p["footprint"] = "SeeedStudio_XIAO_RP2040";
    for (auto& p : j["parts"])
        if (p["id"] == "D1") p["tile"] = 1;
    j["parts"].erase(3);  // D1 would overlap the board
    for (auto it = j["pads"].begin(); it != j["pads"].end();) it = (*it)["part"] == "D1" ? j["pads"].erase(it) : it + 1;
    const auto b = chitos::build_board(chitos::parse_design(j), fab_library());
    for (const auto& pad : part_called(b, "R1").pads)
        if (pad.leg) EXPECT_EQ(pad.side, layer_side::bottom) << pad.name;
}

// Pogo connectors are the only links between faces.
TEST(Board, FacesMeetOnlyThroughPogoPins)
{
    const auto& g = tetra().graph;
    for (const auto& e : g.edges) {
        EXPECT_EQ(e.kind, edge_kind::pogo);
        EXPECT_NE(g.nodes[e.a].face, g.nodes[e.b].face);
    }
    EXPECT_EQ(g.edges.size(), tetra().pogos.size());
}

TEST(Board, NetsHoldTheirPadsBatteryFirst)
{
    const auto& b = tetra();
    ASSERT_EQ(b.terminals.size(), 2u);
    EXPECT_EQ(b.terminals[0].net, "PWR");
    EXPECT_EQ(b.terminals[0].nodes.size(), 14u);  // 12 LEDs and both + tabs
    EXPECT_EQ(b.terminals[1].nodes.size(), 14u);  // 12 LEDs and both landings of the - pad
    for (const auto& t : b.terminals) {
        EXPECT_EQ(chitos::pin_count(b, t), 13);
        EXPECT_EQ(b.graph.nodes[t.nodes.front()].label.rfind("BT1", 0), 0u);
    }
}

// The holder's two + tabs are one piece of metal; other pads are not joined.
TEST(Board, PadsOfOneNameAreOnePin)
{
    std::set<int> pins;
    for (const auto& pt : tetra().parts)
        for (const auto& at : pt.pad_nodes) pins.insert(tetra().graph.nodes[at.front()].resource);
    EXPECT_EQ(pins.size(), 12u * 2 + 2);
}

TEST(Board, OnlyPadsWithSomewhereToGoAreWired)
{
    const auto b = design_board("three_net");
    const auto& sw = part_called(b, "S1");
    EXPECT_TRUE(pad_called(sw, "1").wired);
    EXPECT_FALSE(pad_called(sw, "3").wired);
    EXPECT_EQ(pad_called(sw, "3").net, -1);

    auto j = design_json("three_net");
    j["nets"].push_back({{"name", "NC"}, {"color", "#888888"}});
    j["pads"].push_back({{"part", "S1"}, {"pad", "3"}, {"net", "NC"}});
    const auto lone = chitos::build_board(chitos::parse_design(j), fab_library());
    EXPECT_EQ(pad_called(part_called(lone, "S1"), "3").net, 4);
    EXPECT_FALSE(pad_called(part_called(lone, "S1"), "3").wired);
}

// On a 70 mm triangle the holder reaches over the tails at the middle of the sides its tabs point to, more so with 4 pins.
TEST(Board, HolderTabBlocksTheConnectorItPointsTo)
{
    const std::map<std::string, int> expected{{"tetra", 1}, {"three_net", 2}, {"cube", 0}};
    for (const auto& [name, count] : expected) {
        const auto b = design_board(name);
        int blocked = 0;
        for (const int part : b.connector_blocker) {
            if (part < 0) continue;
            ++blocked;
            EXPECT_EQ(b.parts[part].id, "BT1") << name;
        }
        EXPECT_EQ(blocked, count) << name;
    }
}

TEST(Board, FewerPinsOnlyWhereTheDesignLeavesThemOpen)
{
    auto j = design_json("three_net");
    j["jointPins"] = {nullptr, 5, 2};
    const auto b = chitos::build_board(chitos::parse_design(j), fab_library());
    ASSERT_EQ(b.params.pogoPins, (std::vector<int>{4, 5, 2, 4, 4, 4}));
    const auto three = chitos::with_fewer_pins(b);
    ASSERT_TRUE(three.has_value());
    EXPECT_EQ(three->params.pogoPins, (std::vector<int>{3, 5, 2, 3, 3, 3}));
    const auto two = chitos::with_fewer_pins(*three);
    ASSERT_TRUE(two.has_value());
    EXPECT_EQ(two->params.pogoPins, (std::vector<int>{2, 5, 2, 2, 2, 2}));
    EXPECT_FALSE(chitos::with_fewer_pins(*two).has_value());
}

// The smaller board is the one the design would have given with these pins.
TEST(Board, FewerPinsMakeTheSameBoardAsAskingForThem)
{
    auto j = design_json("three_net");
    const auto smaller = chitos::with_fewer_pins(design_board("three_net"));
    j["jointPins"] = std::vector<int>(6, 3);
    const auto asked = chitos::build_board(chitos::parse_design(j), fab_library());
    ASSERT_TRUE(smaller.has_value());
    EXPECT_EQ(smaller->connectors.size(), asked.connectors.size());
    EXPECT_EQ(smaller->connector_blocker, asked.connector_blocker);
    ASSERT_EQ(smaller->graph.nodes.size(), asked.graph.nodes.size());
    for (std::size_t i = 0; i < asked.graph.nodes.size(); ++i) {
        EXPECT_EQ(smaller->graph.nodes[i].label, asked.graph.nodes[i].label);
        EXPECT_EQ(smaller->graph.nodes[i].pos, asked.graph.nodes[i].pos);
    }
    for (std::size_t n = 0; n < asked.terminals.size(); ++n) EXPECT_EQ(smaller->terminals[n].nodes, asked.terminals[n].nodes);
}

// A pin's tail would come out under the part standing there.
TEST(Board, PartOverAConnectorBlocksIt)
{
    const auto& c = tetra().connectors.front();
    auto j = design_json("three_net");
    auto& led = j["parts"][3];
    led["tile"] = c.pad_face;
    led["pos"] = {c.female_centre.x(), c.female_centre.y()};
    led["rot"] = std::atan2(c.female_dir.y(), c.female_dir.x()) * 180 / M_PI;
    const auto b = chitos::build_board(chitos::parse_design(j), fab_library());
    ASSERT_GE(b.connector_blocker.front(), 0);
    EXPECT_EQ(b.parts[b.connector_blocker.front()].id, "D1");
}

// Regular octahedron: obtuse joints, so the female housings stand on spacers.
chitos::net octahedron_net(double edge)
{
    const double r = edge / std::sqrt(2.0);
    chitos::mesh m;
    m.vertices = {{r, 0, 0}, {0, r, 0}, {-r, 0, 0}, {0, -r, 0}, {0, 0, r}, {0, 0, -r}};
    for (int k = 0; k < 4; ++k) {
        m.faces.push_back({k, (k + 1) % 4, 4});
        m.faces.push_back({(k + 1) % 4, k, 5});
    }
    return chitos::fixtures::loose_net(m);
}

// The tip follows from the pin tile's pose and the riser on it, the pad from its own tile's pose.
TEST(Contact, PinTipLandsOnThePadWhenFolded)
{
    const chitos::params p;
    for (const auto& net : {chitos::make_tet_net(70), octahedron_net(70)}) {
        const auto set = chitos::pogo_candidates(net, p);
        ASSERT_FALSE(set.pairs.empty());
        for (const auto& q : set.pairs)
            EXPECT_LT((chitos::pin_tip(net, q, set.connectors[q.connector].standoff + p.pogoMaleHeight) -
                       net.faces[q.pad_face].to_folded(q.pad)).norm(), 1e-9);
    }
}

TEST(Contact, ShiftedPinOrTileMissesThePad)
{
    auto net = chitos::make_tet_net(70);
    const auto set = chitos::pogo_candidates(net, chitos::params{});
    ASSERT_FALSE(set.pairs.empty());
    const auto q = set.pairs.front();
    const double reach = set.connectors[q.connector].standoff + chitos::params{}.pogoMaleHeight;
    const auto gap = [&](const chitos::pogo_pair& pair) {
        return (chitos::pin_tip(net, pair, reach) - net.faces[pair.pad_face].to_folded(pair.pad)).norm();
    };
    auto moved = q;
    moved.pin += chitos::vec2(0.6, 0.8);
    EXPECT_NEAR(gap(moved), 1.0, 1e-9);
    moved = q;
    moved.riser += 0.5;
    EXPECT_NEAR(gap(moved), 0.5, 1e-9);
    net.faces[q.pad_face].offset += chitos::vec3(0, 0, 2);
    EXPECT_NEAR(gap(q), 2.0, 1e-9);
}

// A contact whose pin is built off its pad stays open, so the net it carries is not connected.
TEST(Contact, VerifierRejectsAShiftedContact)
{
    for (const double shift : {0.0, 0.5}) {
        chitos::board moved = tetra();
        moved.pogos[0].pin += chitos::vec2(shift, 0);
        chitos::place_contacts(moved);
        const std::vector<chitos::terminal_set> ends{{"SIG", {moved.pogo_pin_nodes[0], moved.pogo_pad_nodes[0]}}};
        const auto v = chitos::verify(moved.graph, ends, {{"SIG", {0}}}, chitos::pogo_close_tol, moved.params);
        EXPECT_EQ(v.ok, shift == 0.0);
    }
}

// Two nets on the two ends of one closed contact touch even if neither claims it.
TEST(Contact, NetsOnBothEndsOfAContactAreShorted)
{
    const auto& b = tetra();
    const std::vector<chitos::terminal_set> ends{{"A", {b.pogo_pin_nodes[0]}}, {"B", {b.pogo_pad_nodes[0]}}};
    const auto v = chitos::verify(b.graph, ends, {{"A", {}}, {"B", {}}}, chitos::pogo_close_tol, b.params);
    EXPECT_FALSE(v.ok);
    EXPECT_EQ(v.shorts.size(), 1u);
}

TEST(Contact, PinAndPadMeetWhenFolded)
{
    const auto& g = tetra().graph;
    ASSERT_FALSE(g.edges.empty());
    for (const auto& e : g.edges) EXPECT_NEAR((g.nodes[e.a].folded - g.nodes[e.b].folded).norm(), 0, 1e-9);
}

TEST(Board, ResourcesInRangeAndFoldedMatchesFace)
{
    const auto& b = tetra();
    for (const auto& n : b.graph.nodes) {
        EXPECT_GE(n.resource, 0);
        EXPECT_LT(n.resource, b.graph.resource_count);
        EXPECT_FALSE(n.label.empty());
        if (n.kind == node_kind::pogo_end && n.face == b.pogos[n.source_id].pin_face) continue;  // a pin tip
        EXPECT_NEAR((b.net.faces[n.face].to_folded(n.pos) - n.folded).norm(), 0, 1e-9);
    }
}

}  // namespace
