#include <gtest/gtest.h>

#include <algorithm>
#include <cmath>
#include <random>
#include <stdexcept>
#include <string>
#include <vector>

#include <Eigen/Geometry>

#include "chitos/pogo.hpp"
#include "mesh_fixtures.hpp"

namespace {

using chitos::net;
using chitos::net_from_pattern;
using chitos::pattern_tile;
using chitos::side_kind;
using chitos::vec2;
using chitos::vec3;
namespace fx = chitos::fixtures;

using pattern = std::vector<pattern_tile>;

pattern pattern_of(const net& n)
{
    pattern out;
    for (const auto& f : n.faces) out.push_back({f.flat, f.folded});
    return out;
}

pattern_tile lying(const std::vector<vec2>& flat)
{
    pattern_tile t{flat, {}};
    for (const vec2& p : flat) t.folded.push_back({p.x(), p.y(), 0});
    return t;
}

void expect_same_net(const net& a, const net& b, double tol)
{
    ASSERT_EQ(a.faces.size(), b.faces.size());
    for (std::size_t i = 0; i < a.faces.size(); ++i) {
        SCOPED_TRACE("face " + std::to_string(i));
        const auto& f = a.faces[i];
        const auto& g = b.faces[i];
        EXPECT_EQ(f.role, g.role);
        EXPECT_EQ(f.parent, g.parent);
        EXPECT_EQ(f.sheet, g.sheet);
        EXPECT_EQ(f.hinge_side, g.hinge_side);
        EXPECT_NEAR(f.fold_angle, g.fold_angle, tol);
        EXPECT_NEAR((f.rotation - g.rotation).norm(), 0, tol);
        EXPECT_NEAR((f.offset - g.offset).norm(), 0, 100 * tol);
        ASSERT_EQ(f.corners(), g.corners());
        for (int k = 0; k < f.corners(); ++k) {
            EXPECT_EQ(f.flat[k], g.flat[k]);
            EXPECT_NEAR((f.folded[k] - g.folded[k]).norm(), 0, 100 * tol);
            EXPECT_EQ(f.sides[k].kind, g.sides[k].kind);
            EXPECT_EQ(f.sides[k].partner_face, g.sides[k].partner_face);
            EXPECT_EQ(f.sides[k].partner_side, g.sides[k].partner_side);
        }
    }
    EXPECT_EQ(a.fold_order, b.fold_order);
    const auto ja = chitos::net_joints(a);
    const auto jb = chitos::net_joints(b);
    ASSERT_EQ(ja.size(), jb.size());
    for (std::size_t i = 0; i < ja.size(); ++i) {
        EXPECT_EQ(ja[i].hinge, jb[i].hinge);
        EXPECT_EQ(ja[i].face_a, jb[i].face_a);
        EXPECT_EQ(ja[i].side_a, jb[i].side_a);
        EXPECT_EQ(ja[i].face_b, jb[i].face_b);
        EXPECT_EQ(ja[i].side_b, jb[i].side_b);
    }
}

std::string complaint(const pattern& p)
{
    try {
        net_from_pattern(p);
    } catch (const std::runtime_error& e) {
        return e.what();
    }
    return "none";
}

// A 70 mm square with a second one hinged on its right side and folded down by a quarter turn.
pattern folded_pair()
{
    return {lying({{0, 0}, {70, 0}, {70, 70}, {0, 70}}),
            {{{70, 0}, {140, 0}, {140, 70}, {70, 70}}, {{70, 0, 0}, {70, 0, -70}, {70, 70, -70}, {70, 70, 0}}}};
}

TEST(Pattern, FindsTheTetrahedronsHingesAndSeams)
{
    const net tet = chitos::make_tet_net(70);
    const net n = net_from_pattern(pattern_of(tet));
    fx::expect_valid_net(n);
    EXPECT_EQ(n.hinges.size(), 3u);
    EXPECT_EQ(n.seams.size(), 3u);
    for (int i = 1; i < 4; ++i) {
        EXPECT_EQ(n.faces[i].parent, 0);
        EXPECT_NEAR(n.faces[i].fold_angle, tet.faces[i].fold_angle, 1e-9);
        EXPECT_NEAR((n.faces[i].rotation - tet.faces[i].rotation).norm(), 0, 1e-9);
    }
}

TEST(Pattern, GivesBackWhatAMeshUnfoldsTo)
{
    for (const auto& m : {fx::box({0, 0, 0}, {60, 60, 60}), fx::moved(fx::open_box(), {1, 2, 3}), fx::l_prism(), fx::saddle()}) {
        const auto t = chitos::make_tiles(m, {70, 12});
        const net n = net_from_pattern(pattern_of(t.net));
        fx::expect_valid_net(n);
        expect_same_net(n, t.net, 1e-9);
    }
}

// Three walls on one edge come apart; with the smallest left out the other two meet again.
TEST(Pattern, FindsTheSameJointsAsMakeTilesWherePiecesWereLeftOut)
{
    chitos::mesh m;
    m.vertices = {{0, 0, 0}, {0, 0, 1}, {1, 0, 0}, {1, 0, 1}, {0, 1, 0}, {0, 1, 1}, {-0.2, -0.2, 0.5}};
    m.faces = {{0, 2, 3, 1}, {0, 1, 5, 4}, {0, 1, 6}};
    const auto t = chitos::make_tiles(m, {70, 2});
    ASSERT_EQ(t.net.faces.size(), 2u);
    EXPECT_EQ(t.net.seams.size(), 1u);
    expect_same_net(net_from_pattern(pattern_of(t.net)), t.net, 0);
}

TEST(Pattern, ItsOwnResultGoesThroughUnchanged)
{
    pattern p = pattern_of(chitos::make_tiles(fx::l_prism(), {70, 12}).net);
    const Eigen::Isometry3d away = Eigen::Translation3d{10, -20, 30} * Eigen::AngleAxisd{0.7, vec3{1, 2, 3}.normalized()};
    for (auto& t : p)
        for (auto& c : t.folded) c = away * c;
    const net once = net_from_pattern(p);
    fx::expect_valid_net(once);
    expect_same_net(net_from_pattern(pattern_of(once)), once, 0);
}

TEST(Pattern, TilesKeepTheirPlaceInTheList)
{
    pattern p = pattern_of(chitos::make_tiles(fx::box({0, 0, 0}, {1, 1, 1}), {70, 12}).net);
    std::reverse(p.begin(), p.end());
    const net n = net_from_pattern(p);
    fx::expect_valid_net(n);
    EXPECT_EQ(n.hinges.size(), 5u);
    EXPECT_EQ(n.seams.size(), 7u);
    for (std::size_t i = 0; i < p.size(); ++i) EXPECT_EQ(n.faces[i].flat, p[i].flat);
}

TEST(Pattern, RoundedCornersStillMeet)
{
    const net exact = chitos::make_tiles(fx::l_prism(), {70, 12}).net;
    pattern p = pattern_of(exact);
    std::mt19937 rng{1};
    std::uniform_real_distribution<double> off{-5e-5, 5e-5};
    for (auto& t : p) {
        for (auto& c : t.flat) c += vec2{off(rng), off(rng)};
        for (auto& c : t.folded) c += vec3{off(rng), off(rng), off(rng)};
    }
    const net n = net_from_pattern(p);
    ASSERT_EQ(n.faces.size(), exact.faces.size());
    for (std::size_t i = 0; i < n.faces.size(); ++i) {
        EXPECT_EQ(n.faces[i].parent, exact.faces[i].parent);
        EXPECT_NEAR(n.faces[i].fold_angle, exact.faces[i].fold_angle, 1e-4);
        for (int k = 0; k < n.faces[i].corners(); ++k) {
            EXPECT_EQ(n.faces[i].sides[k].kind, exact.faces[i].sides[k].kind);
            EXPECT_LT((n.faces[i].to_folded(n.faces[i].flat[k]) - exact.faces[i].folded[k]).norm(), 5e-4);
        }
    }
    expect_same_net(net_from_pattern(pattern_of(n)), n, 0);
}

// A vent took part of the second tile's side.
TEST(Pattern, SidesThatMeetOnlyInPartAreOpen)
{
    pattern p = folded_pair();
    EXPECT_EQ(net_from_pattern(p).hinges.size(), 1u);
    p[1].flat[3] = {70, 50};
    p[1].folded[3] = {70, 50, 0};
    const net n = net_from_pattern(p);
    EXPECT_EQ(fx::count_sheets(n), 2);
    EXPECT_EQ(fx::count_sides(n, side_kind::boundary), 8);

    p[0] = lying({{0, 0}, {70, 0}, {70, 50}, {70, 70}, {0, 70}});
    const net matched = net_from_pattern(p);
    fx::expect_valid_net(matched);
    EXPECT_EQ(matched.hinges.size(), 1u);
}

// Laid flat the two outer tiles touch, folded they stand apart.
TEST(Pattern, SidesThatTouchOnlyWhenFlatAreOpen)
{
    pattern p{lying({{0, 0}, {70, 0}, {70, 70}, {0, 70}}),
              {{{70, 70}, {140, 70}, {140, 140}, {70, 140}}, {{70, 70, 0}, {140, 70, 0}, {140, 140, 0}, {70, 140, 0}}},
              {{{70, 0}, {140, 0}, {140, 70}, {70, 70}}, {{70, 0, 0}, {70, 0, -70}, {70, 70, -70}, {70, 70, 0}}}};
    const net n = net_from_pattern(p);
    EXPECT_EQ(n.hinges.size(), 1u);
    EXPECT_EQ(n.seams.size(), 0u);
    EXPECT_EQ(n.faces[2].parent, 0);
    EXPECT_EQ(n.faces[1].sheet, 1);
}

TEST(Pattern, TilesRoundAFlatCornerAreCutOnce)
{
    pattern p;
    for (const vec2& at : {vec2{0, 0}, vec2{70, 0}, vec2{70, 70}, vec2{0, 70}})
        p.push_back(lying({at, at + vec2{70, 0}, at + vec2{70, 70}, at + vec2{0, 70}}));
    const net n = net_from_pattern(p);
    fx::expect_valid_net(n);
    EXPECT_EQ(n.hinges.size(), 3u);
    EXPECT_EQ(n.seams.size(), 1u);
    EXPECT_EQ(n.faces[1].parent, 0);
    EXPECT_EQ(n.faces[2].parent, 1);
    EXPECT_EQ(n.faces[3].parent, 0);
}

TEST(Pattern, TwoTilesRoundAHoleHangOnOneOfTheirSides)
{
    const pattern p{lying({{0, 0}, {30, 0}, {30, 10}, {10, 10}, {10, 20}, {30, 20}, {30, 30}, {0, 30}}),
                    lying({{30, 0}, {40, 0}, {40, 30}, {30, 30}, {30, 20}, {30, 10}})};
    const net n = net_from_pattern(p);
    fx::expect_valid_net(n);
    EXPECT_EQ(n.hinges.size(), 1u);
    EXPECT_EQ(n.seams.size(), 1u);
    EXPECT_EQ(fx::count_sheets(n), 1);
}

// Four sides lie on that edge.
TEST(Pattern, CubesTouchingAlongAnEdgeStayClosed)
{
    const pattern one = pattern_of(chitos::make_tiles(fx::box({0, 0, 0}, {1, 1, 1}), {70, 12}).net);
    const auto seam_edge = [&] {
        const net n = net_from_pattern(one);
        const auto& s = n.seams.front();
        const auto& f = n.faces[s.face_a];
        return std::pair{f.folded[s.side_a], f.folded[(s.side_a + 1) % f.corners()]};
    }();
    // the second cube is the first after half a turn about that edge
    const vec3 axis = (seam_edge.second - seam_edge.first).normalized();
    const Eigen::Isometry3d turn =
        Eigen::Translation3d{seam_edge.first} * Eigen::AngleAxisd{M_PI, axis} * Eigen::Translation3d{-seam_edge.first};
    pattern both = one;
    for (pattern_tile t : one) {
        for (vec2& c : t.flat) c.x() += 1000;
        for (vec3& c : t.folded) c = turn * c;
        both.push_back(std::move(t));
    }
    const net n = net_from_pattern(both);
    fx::expect_valid_net(n);
    EXPECT_EQ(fx::count_sheets(n), 2);
    EXPECT_EQ(n.hinges.size(), 10u);
    EXPECT_EQ(n.seams.size(), 14u);
    EXPECT_EQ(fx::count_sides(n, side_kind::boundary), 0);
    for (const auto& s : n.seams) EXPECT_EQ(n.faces[s.face_a].sheet, n.faces[s.face_b].sheet);
}

// Nothing tells which two of the three belong together.
TEST(Pattern, PagesOfABookStayApart)
{
    pattern p;
    for (const double turn : {0.0, 1.0, 2.0}) {
        const double left = 100 * turn;
        const vec3 out{70 * std::cos(turn), 70 * std::sin(turn), 0};
        p.push_back({{{left, 0}, {left + 70, 0}, {left + 70, 70}, {left, 70}}, {{0, 0, 0}, out, out + vec3{0, 0, 70}, {0, 0, 70}}});
    }
    std::swap(p[1].folded[0], p[1].folded[3]);
    std::swap(p[1].folded[1], p[1].folded[2]);
    const net n = net_from_pattern(p);
    fx::expect_valid_net(n);
    EXPECT_EQ(fx::count_sides(n, side_kind::boundary), 12);
}

TEST(Pattern, RefusesATileThatIsNotACopyOfItsOutline)
{
    EXPECT_EQ(complaint({}), "pattern: no tiles");
    ASSERT_EQ(complaint(folded_pair()), "none");

    pattern p = folded_pair();
    for (vec2& c : p[1].flat) c.x() = 210 - c.x();
    EXPECT_EQ(complaint(p), "pattern: tile 1 is mirrored, its flat corners run clockwise");

    p = folded_pair();
    p[1].folded[2].x() += 0.1;
    EXPECT_EQ(complaint(p), "pattern: tile 1 is not flat when folded");

    p = folded_pair();
    for (int k : {1, 2}) p[1].folded[k].z() -= 0.1;
    EXPECT_EQ(complaint(p), "pattern: tile 1 has another shape folded than flat");

    p = folded_pair();
    p[1].folded.pop_back();
    EXPECT_EQ(complaint(p), "pattern: tile 1 has 4 corners flat but 3 folded");

    p = folded_pair();
    p[1].flat.resize(2);
    p[1].folded.resize(2);
    EXPECT_EQ(complaint(p), "pattern: tile 1 needs at least three corners");

    p = folded_pair();
    p[1] = lying({{70, 0}, {140, 70}, {140, 0}, {70, 71}});
    EXPECT_EQ(complaint(p), "pattern: tile 1 touches itself");
}

TEST(Pattern, RefusesTilesThatOverlapWhenFlat)
{
    const auto shifted = [](double by) {
        pattern p = folded_pair();
        p.insert(p.begin(), lying({{-100, 0}, {-30, 0}, {-30, 70}, {-100, 70}}));
        for (vec2& c : p[2].flat) c.x() -= by;
        return p;
    };
    EXPECT_EQ(complaint(shifted(0.0005)), "none");
    EXPECT_EQ(complaint(shifted(0.01)), "pattern: tiles 1 and 2 overlap when flat");
    EXPECT_EQ(complaint(shifted(70)), "pattern: tiles 1 and 2 overlap when flat");

    const pattern inside{lying({{0, 0}, {70, 0}, {70, 70}, {0, 70}}), lying({{20, 20}, {40, 20}, {40, 40}, {20, 40}})};
    EXPECT_EQ(complaint(inside), "pattern: tiles 0 and 1 overlap when flat");
}

}  // namespace
