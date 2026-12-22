#include <gtest/gtest.h>

#include <cmath>

#include "chitos/board.hpp"
#include "chitos/footprint.hpp"
#include "chitos/mesh.hpp"
#include "chitos/solve.hpp"

namespace {

using chitos::edge_kind;
using chitos::node_kind;

class BoardTest : public ::testing::Test {
protected:
    static void SetUpTestSuite() { b_ = new chitos::board{chitos::build_board(chitos::params{})}; }
    static void TearDownTestSuite()
    {
        delete b_;
        b_ = nullptr;
    }
    static const chitos::board& b() { return *b_; }

private:
    static chitos::board* b_;
};

chitos::board* BoardTest::b_ = nullptr;

// A pin's tail passes through the tile, so its cable is soldered on the outer side.
TEST_F(BoardTest, PogoTailsAreSolderedOnTop)
{
    for (std::size_t q = 0; q < b().pogos.size(); ++q)
        for (const int v : {b().pogo_pin_nodes[q], b().pogo_pad_nodes[q]})
            EXPECT_EQ(b().graph.nodes[v].side, chitos::layer_side::top) << "pair " << q;
}

TEST_F(BoardTest, PlacesTwelveLedsAndOneBattery)
{
    int leds = 0;
    int batteries = 0;
    std::vector<int> per_face(4, 0);
    for (const auto& p : b().parts) {
        ASSERT_EQ(p.pads.size(), 2u);
        EXPECT_NE(p.pads[0].net, p.pads[1].net);
        if (p.kind == chitos::part_kind::led) {
            ++leds;
            ++per_face[p.face];
        } else {
            ++batteries;
            EXPECT_EQ(p.face, 0);
        }
    }
    EXPECT_EQ(leds, 12);
    EXPECT_EQ(batteries, 1);
    for (int n : per_face) EXPECT_EQ(n, 3);
}

// Part sizes come from the fab footprints, rotated with the part.
TEST_F(BoardTest, PartsTakeTheirPadsFromFootprints)
{
    const auto lib = chitos::load_parts_library(chitos::default_footprint_dir());
    for (const auto& p : b().parts) {
        const auto& fp = p.kind == chitos::part_kind::led ? lib.led : lib.battery;
        EXPECT_EQ(p.footprint, fp.name);
        EXPECT_NEAR(p.body.x(), fp.courtyard.x(), 1e-9);
        EXPECT_NEAR(p.body.y(), fp.courtyard.y(), 1e-9);
        EXPECT_NEAR(p.axis.norm(), 1, 1e-9);
        const auto& pwr = p.pads[0].net == chitos::pwr_net ? p.pads[0] : p.pads[1];
        const auto& gnd = p.pads[0].net == chitos::pwr_net ? p.pads[1] : p.pads[0];
        if (p.kind == chitos::part_kind::led) {
            EXPECT_NEAR((pwr.pos - gnd.pos).norm(), 3.4, 1e-9);
            EXPECT_NEAR(pwr.size.x(), 1.4, 1e-9);
        } else {
            // + on a holder tab, - on the pad under the cell
            EXPECT_NEAR((pwr.pos - p.pos).norm(), 11.45, 1e-9);
            EXPECT_NEAR((gnd.pos - p.pos).norm(), 0, 1e-9);
            EXPECT_TRUE(gnd.round);
        }
    }
}

// Each LED points at its corner with PWR inward, so PWR rings the inside of a face and GND the
// outside, and the two nets never have to cross.
TEST_F(BoardTest, EveryLedPointsAtItsCornerWithPwrInward)
{
    for (const auto& pt : b().parts) {
        if (pt.kind != chitos::part_kind::led) continue;
        const auto& f = b().net.faces[pt.face];
        const chitos::vec2 centre = (f.flat[0] + f.flat[1] + f.flat[2]) / 3;
        EXPECT_NEAR(std::abs(pt.axis.dot((pt.pos - centre).normalized())), 1.0, 1e-9) << pt.id;
        const auto& pwr = pt.pads[0].net == "PWR" ? pt.pads[0] : pt.pads[1];
        const auto& gnd = pt.pads[0].net == "PWR" ? pt.pads[1] : pt.pads[0];
        EXPECT_LT((pwr.pos - centre).norm(), (gnd.pos - centre).norm()) << pt.id;
    }
}

TEST_F(BoardTest, BatteryPointsAtCornerZeroSquareToItsHinge)
{
    const auto& f = b().net.faces[0];
    ASSERT_EQ(f.sides[1].kind, chitos::side_kind::hinge);
    const chitos::vec2 hinge = (f.flat[2] - f.flat[1]).normalized();
    for (const auto& pt : b().parts) {
        if (pt.kind != chitos::part_kind::battery) continue;
        EXPECT_NEAR(pt.axis.dot(hinge), 0, 1e-9);
        EXPECT_GT(pt.axis.dot(f.flat[0] - pt.pos), 0);
    }
}

// The - pad lies under the cell, so its cable comes up through the tile from underneath.
TEST_F(BoardTest, PadsUnderTheCellAreReachedFromUnderneath)
{
    for (const auto& pt : b().parts) {
        if (pt.kind != chitos::part_kind::battery) continue;
        for (std::size_t i = 0; i < pt.pads.size(); ++i) {
            const auto& n = b().graph.nodes[pt.pad_nodes[i]];
            const bool under = (pt.pads[i].pos - pt.pos).norm() < 10.0;
            EXPECT_EQ(n.side, under ? chitos::layer_side::bottom : chitos::layer_side::top) << pt.pads[i].net;
        }
    }
}

TEST(Board, KeepsTheGivenPogoPitch)
{
    chitos::params p;
    p.pogoPitch = 2.2;
    EXPECT_NEAR(chitos::build_board(p).params.pogoPitch, 2.2, 1e-12);
}

// Pogo connectors are the only links between faces.
TEST_F(BoardTest, FacesMeetOnlyThroughPogoPins)
{
    const auto& g = b().graph;
    for (const auto& e : g.edges) {
        if (e.kind != chitos::edge_kind::pogo) EXPECT_EQ(g.nodes[e.a].face, g.nodes[e.b].face);
    }
}

TEST_F(BoardTest, TerminalsCoverEveryPadBatteryFirst)
{
    ASSERT_EQ(b().terminals.size(), 2u);
    EXPECT_EQ(b().terminals[0].net, "PWR");
    EXPECT_EQ(b().terminals[1].net, "GND");
    for (const auto& t : b().terminals) {
        EXPECT_EQ(t.nodes.size(), 13u);
        EXPECT_EQ(b().graph.nodes[t.nodes.front()].kind, node_kind::battery_pad);
    }
}

TEST_F(BoardTest, PogoEdgesJoinPinAndPad)
{
    const auto& g = b().graph;
    int pogo_edges = 0;
    for (const auto& e : g.edges)
        if (e.kind == edge_kind::pogo) {
            ++pogo_edges;
            EXPECT_NEAR((g.nodes[e.a].folded - g.nodes[e.b].folded).norm(), 0, 1e-9);
        }
    EXPECT_EQ(pogo_edges, static_cast<int>(b().pogos.size()));
    EXPECT_GT(pogo_edges, 0);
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
    return chitos::unfold(m);
}

// The tip follows from the pin tile's pose and the riser on it, the pad from its own tile's pose.
TEST(Contact, PinTipLandsOnThePadWhenFolded)
{
    const chitos::params p;
    for (const auto& net : {chitos::make_tet_net(70), octahedron_net(70)}) {
        const auto set = chitos::pogo_candidates(net, p);
        ASSERT_FALSE(set.pairs.empty());
        for (const auto& q : set.pairs)
            EXPECT_LT((chitos::pin_tip(net, q, set.connectors[q.connector].standoff) -
                       net.faces[q.pad_face].to_folded(q.pad)).norm(), 1e-9);
    }
}

TEST(Contact, ShiftedPinOrTileMissesThePad)
{
    auto net = chitos::make_tet_net(70);
    const auto set = chitos::pogo_candidates(net, chitos::params{});
    ASSERT_FALSE(set.pairs.empty());
    const auto q = set.pairs.front();
    const double standoff = set.connectors[q.connector].standoff;
    const auto gap = [&](const chitos::pogo_pair& pair) {
        return (chitos::pin_tip(net, pair, standoff) - net.faces[pair.pad_face].to_folded(pair.pad)).norm();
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
TEST_F(BoardTest, VerifierRejectsAShiftedContact)
{
    for (const double shift : {0.0, 0.5}) {
        chitos::board moved = b();
        moved.pogos[0].pin += chitos::vec2(shift, 0);
        chitos::place_contacts(moved);
        const std::vector<chitos::terminal_set> ends{{"SIG", {moved.pogo_pin_nodes[0], moved.pogo_pad_nodes[0]}}};
        ASSERT_EQ(moved.graph.edges[0].kind, edge_kind::pogo);
        const auto v = chitos::verify(moved.graph, ends, {{"SIG", {0}}}, chitos::pogo_close_tol, moved.params);
        EXPECT_EQ(v.ok, shift == 0.0);
    }
}

// Two nets on the two ends of one closed contact touch even if neither claims it.
TEST_F(BoardTest, NetsOnBothEndsOfAContactAreShorted)
{
    const std::vector<chitos::terminal_set> ends{{"A", {b().pogo_pin_nodes[0]}}, {"B", {b().pogo_pad_nodes[0]}}};
    const auto v = chitos::verify(b().graph, ends, {{"A", {}}, {"B", {}}}, chitos::pogo_close_tol, b().params);
    EXPECT_FALSE(v.ok);
    EXPECT_EQ(v.shorts.size(), 1u);
}

TEST_F(BoardTest, ResourcesInRangeAndFoldedMatchesFace)
{
    const auto& g = b().graph;
    for (const auto& n : g.nodes) {
        EXPECT_GE(n.resource, 0);
        EXPECT_LT(n.resource, g.resource_count);
        if (n.kind == node_kind::pogo_end && n.face == b().pogos[n.source_id].pin_face) continue;  // a pin tip
        EXPECT_NEAR((b().net.faces[n.face].to_folded(n.pos) - n.folded).norm(), 0, 1e-9);
    }
}

}  // namespace
