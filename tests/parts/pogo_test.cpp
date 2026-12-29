#include <gtest/gtest.h>

#include <algorithm>
#include <cmath>
#include <map>
#include <string>
#include <vector>

#include <Eigen/Geometry>
#include <nlohmann/json.hpp>

#include "mesh/mesh.hpp"
#include "parts/pogo.hpp"
#include "fixtures/designs.hpp"
#include "fixtures/mesh_fixtures.hpp"

namespace {

using chitos::vec2;

double dist_to_side(const chitos::face& f, int side, const vec2& p)
{
    const vec2 a = f.flat[side];
    const vec2 d = (f.flat[(side + 1) % f.corners()] - a).normalized();
    const vec2 r = p - a;
    return std::abs(d.x() * r.y() - d.y() * r.x());
}

bool inside(const chitos::face& f, const vec2& p)
{
    for (int k = 0; k < f.corners(); ++k) {
        const vec2 e = f.flat[(k + 1) % f.corners()] - f.flat[k];
        const vec2 r = p - f.flat[k];
        if (e.x() * r.y() - e.y() * r.x() < -1e-9) return false;
    }
    return true;
}

double cross2(const vec2& a, const vec2& b) { return a.x() * b.y() - a.y() * b.x(); }

chitos::params any_angle()
{
    chitos::params p;
    p.pogoMaxAxisAngle = M_PI / 2;
    return p;
}

TEST(Pogo, HousingGrowsOnePitchPerPin)
{
    const chitos::params p;
    EXPECT_NEAR(chitos::pogo_housing_length(2, p), p.pogoPitch + 2 * p.pogoHousingEnd, 1e-12);
    EXPECT_NEAR(chitos::pogo_housing_length(5, p) - chitos::pogo_housing_length(4, p), p.pogoPitch, 1e-12);
}

// MPM-VB0-102 to -105 drawings: flange 18.90 to 26.40, magnets 11.00 to 18.50 apart.
TEST(Pogo, DefaultsMatchTheEdacDrawings)
{
    const chitos::params p;
    EXPECT_NEAR(chitos::pogo_housing_length(2, p), 18.9, 1e-9);
    EXPECT_NEAR(chitos::pogo_housing_length(5, p), 26.4, 1e-9);
    EXPECT_NEAR(p.pogoPitch + 2 * p.pogoMagnetOffset, 11.0, 1e-9);
    EXPECT_NEAR(4 * p.pogoPitch + 2 * p.pogoMagnetOffset, 18.5, 1e-9);
}

TEST(Pogo, EachJointUsesItsOwnPinCount)
{
    auto p = any_angle();
    p.pogoPins = {2, 3, 5, 4, 2, 3};
    const auto net = chitos::make_tet_net(p.L);
    const auto set = chitos::pogo_candidates(net, p);
    for (int s = 0; s < 6; ++s) {
        int on_seam = 0;
        for (const auto& c : set.connectors) {
            if (c.seam != s) continue;
            ++on_seam;
            ASSERT_EQ(c.pins, p.pogoPins[s]);
            ASSERT_EQ(static_cast<int>(c.pairs.size()), c.pins);
            for (int k = 0; k < c.pins; ++k) {
                const auto& q = set.pairs[c.pairs[k]];
                EXPECT_EQ(q.connector, &c - set.connectors.data());
                EXPECT_EQ(q.index, k);
                EXPECT_NEAR(cross2(q.pin - set.pairs[c.pairs[0]].pin, c.male_dir), 0, 1e-9);  // on the pin row
                if (k > 0) EXPECT_NEAR((q.pin - set.pairs[c.pairs[k - 1]].pin).norm(), p.pogoPitch, 1e-9);
            }
        }
        EXPECT_GT(on_seam, 0) << "seam " << s;
    }
}

TEST(Pogo, HousingsOnASeamDoNotOverlap)
{
    auto p = any_angle();
    p.pogoPins = {5, 4, 3, 5, 4, 3};
    const auto net = chitos::make_tet_net(p.L);
    const auto set = chitos::pogo_candidates(net, p);
    for (std::size_t i = 0; i < set.connectors.size(); ++i)
        for (std::size_t j = i + 1; j < set.connectors.size(); ++j) {
            const auto& a = set.connectors[i];
            const auto& b = set.connectors[j];
            if (a.seam != b.seam || a.pin_face != b.pin_face) continue;
            EXPECT_GE((a.male_centre - b.male_centre).norm(), a.length + p.pogoConnectorGap - 1e-9);
        }
}

TEST(Pogo, ConnectorKeptOnlyIfEveryPinPasses)
{
    const chitos::params p;
    const auto net = chitos::make_tet_net(p.L);
    const auto set = chitos::pogo_candidates(net, p);
    ASSERT_FALSE(set.connectors.empty());
    std::size_t pins = 0;
    for (const auto& c : set.connectors) {
        pins += c.pairs.size();
        for (const int i : c.pairs) EXPECT_LE(set.pairs[i].axis_angle, p.pogoMaxAxisAngle);
    }
    EXPECT_EQ(pins, set.pairs.size());
}

// Like a test clip: the male housing faces the pad tile, and pins press straight down onto pads.
TEST(Pogo, PinPressesStraightOntoItsPad)
{
    const chitos::params p;
    const auto net = chitos::make_tet_net(p.L);
    const auto set = chitos::pogo_candidates(net, p);
    ASSERT_FALSE(set.pairs.empty());
    for (const auto& q : set.pairs) {
        const auto& pin_face = net.faces[q.pin_face];
        const auto& pad_face = net.faces[q.pad_face];
        EXPECT_NEAR((pad_face.to_folded(q.pad) - q.meet).norm(), 0, 1e-9);
        const chitos::vec3 axis = q.base - q.meet;
        EXPECT_NEAR(axis.norm(), p.pogoStandoff, 1e-9);
        // along the pad tile's normal, on its inner (tulle) side
        EXPECT_NEAR(axis.normalized().dot(-chitos::folded_normal(pad_face)), 1, 1e-9);
        EXPECT_TRUE(inside(pad_face, q.pad));
        EXPECT_TRUE(inside(pin_face, q.pin));
    }
}

TEST(Pogo, FemaleHousingLiesNextToItsJoint)
{
    const chitos::params p;
    const auto net = chitos::make_tet_net(p.L);
    const auto set = chitos::pogo_candidates(net, p);
    ASSERT_FALSE(set.connectors.empty());
    const auto g = chitos::pogo_geometry(std::acos(1.0 / 3.0), p);
    EXPECT_GE(g.pad_setback, p.pogoHousingWidth / 2);  // the housing stays on its tile
    const auto joints = chitos::net_joints(net);
    for (const auto& c : set.connectors) {
        const auto& s = joints[c.seam];
        const int side = c.pad_face == s.face_a ? s.side_a : s.side_b;
        EXPECT_NEAR(dist_to_side(net.faces[c.pad_face], side, c.female_centre), g.pad_setback, 1e-9);
        EXPECT_TRUE(inside(net.faces[c.pin_face], c.male_centre));
    }
}

// At a seam the closing flap turns about a hinge in its own plane, so its pads move along its normal, straight onto
// fixed pins. Pins riding on the closing flap sweep sideways and close less of the seam.
TEST(Pogo, SeamPadsOnTheClosingFlapMeetFixedPinsHeadOn)
{
    chitos::params p;
    const auto net = chitos::make_tet_net(p.L);
    const auto set = chitos::pogo_candidates(net, p);
    ASSERT_FALSE(set.pairs.empty());
    for (const auto& q : set.pairs) {
        if (q.seam < 3) EXPECT_GT(q.pad_face, q.pin_face);
        EXPECT_LT(q.axis_angle, 1e-6);
    }
    p.pogoMaxAxisAngle = M_PI / 2;
    for (const auto& q : chitos::pogo_candidates(net, p).pairs)
        if (q.seam < 3) EXPECT_GT(q.pad_face, q.pin_face);
}

TEST(Pogo, CoversPointsInsideHousingOnly)
{
    const chitos::params p;
    const auto net = chitos::make_tet_net(p.L);
    const auto set = chitos::pogo_candidates(net, p);
    ASSERT_FALSE(set.connectors.empty());
    const auto& c = set.connectors.front();
    const vec2 side{-c.male_dir.y(), c.male_dir.x()};
    EXPECT_TRUE(chitos::pogo_covers(c, c.pin_face, c.male_centre, 0, p));
    EXPECT_TRUE(chitos::pogo_covers(c, c.pad_face, c.female_centre, 0, p));
    EXPECT_FALSE(chitos::pogo_covers(c, c.pad_face, c.male_centre + 50 * side, 0, p));
    const vec2 end = c.male_centre + c.male_dir * (c.length / 2 + 0.4);
    EXPECT_FALSE(chitos::pogo_covers(c, c.pin_face, end, 0, p));
    EXPECT_TRUE(chitos::pogo_covers(c, c.pin_face, end, 0.5, p));
}

TEST(Pogo, ShortSeamHasNoRoom)
{
    chitos::params p;
    p.L = 10;
    EXPECT_TRUE(chitos::pogo_candidates(chitos::make_tet_net(p.L), p).connectors.empty());
}

TEST(PogoParams, PinCountsRoundTripAndRejectOutOfRange)
{
    chitos::params p;
    p.pogoPins = {2, 4, 5, 3, 2, 5};
    const nlohmann::json j = p;
    EXPECT_EQ(j.at("pogoPins"), nlohmann::json::array({2, 4, 5, 3, 2, 5}));
    EXPECT_EQ(j.get<chitos::params>().pogoPins, p.pogoPins);
    EXPECT_THROW((nlohmann::json{{"pogoPins", {2, 6, 3, 2, 2, 2}}}.get<chitos::params>()), std::invalid_argument);
    EXPECT_THROW((nlohmann::json{{"pogoPins", {1, 2, 3, 2, 2, 2}}}.get<chitos::params>()), std::invalid_argument);
    EXPECT_THROW((nlohmann::json{{"pogoPins", nlohmann::json::array()}}.get<chitos::params>()), std::invalid_argument);
}

}  // namespace

namespace {

chitos::pogo_connector box_at(int face, const chitos::vec2& centre, const chitos::vec2& dir)
{
    chitos::pogo_connector c;
    c.pins = 2;
    c.pin_face = face;
    c.pad_face = face + 10;
    c.male_centre = centre;
    c.male_dir = dir.normalized();
    c.female_centre = centre;
    c.female_dir = dir.normalized();
    c.length = 10;
    c.male_width = c.male_housing = 2;
    return c;
}

TEST(PogoOverlap, CrossingHousingsOverlapEvenWithNoCornerInside)
{
    const chitos::params p;
    const auto a = box_at(1, {0, 0}, {1, 0});
    EXPECT_TRUE(chitos::pogo_overlap(a, box_at(1, {0, 0}, {0, 1}), p));         // a plus sign
    EXPECT_TRUE(chitos::pogo_overlap(a, box_at(1, {9.5, 0}, {1, 0}), p));       // end to end, touching
    EXPECT_FALSE(chitos::pogo_overlap(a, box_at(1, {10.5, 0}, {1, 0}), p));
    EXPECT_FALSE(chitos::pogo_overlap(a, box_at(1, {0, 8}, {1, 1}), p));         // diagonal, clear above
    EXPECT_FALSE(chitos::pogo_overlap(a, box_at(2, {0, 0}, {0, 1}), p));        // other face
}

TEST(PogoOverlap, HousingsThatShareTileAreaRuleEachOtherOut)
{
    for (const int pins : {2, 5}) {
        chitos::params p;
        p.pogoPins = {pins, pins, pins, pins, pins, pins};
        p.pogoMaxAxisAngle = M_PI / 2;  // most candidates, so corners get crowded
        const auto set = chitos::pogo_candidates(chitos::make_tet_net(p.L), p);
        for (std::size_t i = 0; i < set.connectors.size(); ++i)
            for (std::size_t j = i + 1; j < set.connectors.size(); ++j)
                EXPECT_TRUE(!chitos::pogo_overlap(set.connectors[i], set.connectors[j], p) || chitos::pogo_clash(set.connectors[i], set.connectors[j], p))
                    << pins << " pins, connectors " << i << " and " << j;
    }
}

}  // namespace

namespace {

// EDAC housings run 18.9 to 26.4 mm; 5 pins on every joint need edges a little over the default 70 mm. With 4 pins
// at 70 mm one hinge has room only with its halves the other way round.
TEST(PogoPlacement, EveryJointGetsAConnectorForAnyPinCount)
{
    for (const auto& [pins, edge] : {std::pair{2, 70.0}, {3, 70.0}, {4, 70.0}, {5, 72.0}}) {
        chitos::params p;
        p.L = edge;
        p.pogoPins = {pins, pins, pins, pins, pins, pins};
        const auto set = chitos::pogo_candidates(chitos::make_tet_net(p.L), p);
        for (int s = 0; s < 6; ++s) {
            const bool found = std::any_of(set.connectors.begin(), set.connectors.end(),
                                           [&](const auto& c) { return c.seam == s; });
            EXPECT_TRUE(found) << pins << " pins, joint " << s;
        }
    }
}

}  // namespace

namespace {

// Seams first, then the hinges, each as the two faces and sides that meet there.
TEST(Joints, ThreeSeamsThenThreeHinges)
{
    const auto net = chitos::make_tet_net(60);
    const auto joints = chitos::net_joints(net);
    ASSERT_EQ(joints.size(), 6u);
    for (int k = 0; k < 6; ++k) {
        const auto& j = joints[k];
        const auto& fa = net.faces[j.face_a];
        EXPECT_EQ(fa.sides[j.side_a].partner_face, j.face_b);
        EXPECT_EQ(fa.sides[j.side_a].partner_side, j.side_b);
        EXPECT_EQ(fa.sides[j.side_a].kind, k < 3 ? chitos::side_kind::seam : chitos::side_kind::hinge);
        EXPECT_EQ(j.hinge, k >= 3);
    }
}

// At a hinge either half may ride on the flap and still meet the other head-on. The female half reaches less far
// into its tile, so it goes on the centre, where three hinges and the battery share the room.
TEST(Pogo, HingeConnectorsCarryPadsOnTheCentreAndPinsOnTheFlap)
{
    const chitos::params p;
    const auto net = chitos::make_tet_net(p.L);
    const auto set = chitos::pogo_candidates(net, p);
    int hinge_pairs = 0;
    for (const auto& q : set.pairs) {
        if (q.seam < 3) continue;
        ++hinge_pairs;
        EXPECT_EQ(q.pad_face, 0);
        EXPECT_EQ(net.faces[q.pin_face].role, chitos::face_role::flap);
        EXPECT_LT(q.axis_angle, 1e-6);
        EXPECT_GT(q.riser, 0.0);
        EXPECT_NEAR((q.meet - q.base).norm(), p.pogoStandoff, 1e-9);
    }
    EXPECT_GT(hinge_pairs, 0);
}

int connectors_on(const chitos::pogo_set& set, int joint)
{
    return static_cast<int>(
        std::count_if(set.connectors.begin(), set.connectors.end(), [&](const auto& c) { return c.seam == joint; }));
}

// Every joint gets one housing before any joint gets a second.
TEST(PogoPlacement, EveryJointGetsOneAtDefaults)
{
    const chitos::params p;
    const auto set = chitos::pogo_candidates(chitos::make_tet_net(p.L), p);
    for (int s = 0; s < 6; ++s) {
        EXPECT_GE(connectors_on(set, s), 1) << "joint " << s;
        EXPECT_LE(connectors_on(set, s), p.pogoCandidatesPerJoint) << "joint " << s;
    }
    for (std::size_t i = 0; i < set.connectors.size(); ++i)
        for (std::size_t j = i + 1; j < set.connectors.size(); ++j)
            EXPECT_FALSE(chitos::pogo_overlap(set.connectors[i], set.connectors[j], p));
}

TEST(PogoPlacement, JointsCrowdedOutByOthersGetACandidate)
{
    for (const double edge : {45.0, 50.0, 55.0})
        for (const int pins : {2, 3, 4, 5}) {
            chitos::params p;
            p.pogoPins = {pins};
            const auto net = chitos::make_tet_net(edge);
            const auto set = chitos::pogo_candidates(net, p);
            const auto joints = chitos::net_joints(net);
            for (int s = 0; s < 6; ++s)
                EXPECT_EQ(connectors_on(set, s) > 0, chitos::max_pins(net, joints[s], p) >= pins)
                    << edge << " mm, " << pins << " pins, joint " << s;
        }
}

// On the pyramid's narrow side tiles the housing in the middle of a side joint is in the way of those at the base.
TEST(PogoPlacement, HousingsInTheWayOfOthersGetOneBeside)
{
    const auto b = chitos::testing::design_board("hexagonal_pyramid");
    std::map<int, std::vector<chitos::pogo_connector>> at;
    for (const auto& c : b.connectors) at[c.seam].push_back(c);
    const auto fits_with = [&](int joint, int other) {
        return std::any_of(at[joint].begin(), at[joint].end(), [&](const auto& c) {
            return std::any_of(at[other].begin(), at[other].end(), [&](const auto& d) { return !chitos::pogo_clash(c, d, b.params); });
        });
    };
    int pairs = 0;
    for (const auto& [joint, _] : at)
        for (const auto& [other, __] : at)
            if (joint < other && ++pairs) EXPECT_TRUE(fits_with(joint, other)) << "joints " << joint << " and " << other;
    EXPECT_EQ(pairs, 66);
}

// The pyramid's base cannot be wired to a side tile that has the female half.
TEST(PogoPlacement, FemaleHalfGoesOnTheLargerTileOfAHinge)
{
    const auto b = chitos::testing::design_board("hexagonal_pyramid");
    const std::vector<chitos::joint> joints = chitos::net_joints(b.net);
    int at_base = 0;
    for (const auto& c : b.connectors) {
        const chitos::joint& j = joints[c.seam];
        if (!j.hinge || b.net.faces[j.face_a].flat.size() == b.net.faces[j.face_b].flat.size()) continue;
        ++at_base;
        EXPECT_EQ(b.net.faces[c.pad_face].flat.size(), 6u);
    }
    EXPECT_GT(at_base, 0);
}

TEST(PogoPlacement, CandidateCountFollowsParam)
{
    chitos::params p;
    p.pogoCandidatesPerJoint = 1;
    const auto set = chitos::pogo_candidates(chitos::make_tet_net(p.L), p);
    for (int s = 0; s < 6; ++s) EXPECT_EQ(connectors_on(set, s), 1) << "joint " << s;
}

TEST(PogoIntervals, EveryJointCloses)
{
    const chitos::params p;
    const auto net = chitos::make_tet_net(p.L);
    for (const auto& j : chitos::net_joints(net)) {
        const auto iv = chitos::closing_intervals(net, j, p);
        ASSERT_FALSE(iv.empty());
        for (const auto& [lo, hi] : iv) {
            EXPECT_GE(lo, p.pogoCornerInset / p.L - 1e-9);
            EXPECT_LE(hi, 1 - p.pogoCornerInset / p.L + 1e-9);
            EXPECT_LT(lo, hi);
        }
    }
}

TEST(PogoIntervals, NoAngleBudgetNoInterval)
{
    chitos::params p;
    p.pogoMaxAxisAngle = -1;
    const auto net = chitos::make_tet_net(p.L);
    for (const auto& j : chitos::net_joints(net)) EXPECT_TRUE(chitos::closing_intervals(net, j, p).empty());
}

// t of a pad along side_a of face_a, from its distance along the pad side
double t_along_side_a(const chitos::net& net, const chitos::joint& j, const chitos::pogo_pair& q,
                      const chitos::params& p)
{
    const bool on_a = q.pad_face == j.face_a;
    const auto& f = net.faces[q.pad_face];
    const int side = on_a ? j.side_a : j.side_b;
    const vec2 a = f.flat[side];
    const vec2 d = f.flat[(side + 1) % f.corners()] - a;
    const double t = (q.pad - a).dot(d) / d.squaredNorm();
    return on_a ? t : 1 - t;
}

TEST(PogoIntervals, EveryPinLiesInAnInterval)
{
    for (const int pins : {2, 5}) {
        chitos::params p;
        p.pogoPins = {pins, pins, pins, pins, pins, pins};
        const auto net = chitos::make_tet_net(p.L);
        const auto joints = chitos::net_joints(net);
        const auto set = chitos::pogo_candidates(net, p);
        for (const auto& c : set.connectors) {
            const auto iv = chitos::closing_intervals(net, joints[c.seam], p);
            const auto within = [&](double t) {
                return std::any_of(iv.begin(), iv.end(), [&](const auto& r) { return t >= r.first - 1e-9 && t <= r.second + 1e-9; });
            };
            const auto& first = set.pairs[c.pairs.front()];
            const auto& last = set.pairs[c.pairs.back()];
            const double t0 = t_along_side_a(net, joints[c.seam], first, p);
            const double t1 = t_along_side_a(net, joints[c.seam], last, p);
            EXPECT_TRUE(within(t0)) << "joint " << c.seam << " t " << t0;
            EXPECT_TRUE(within(t1)) << "joint " << c.seam << " t " << t1;
            // both ends in the same interval
            EXPECT_TRUE(std::any_of(iv.begin(), iv.end(), [&](const auto& r) {
                return std::min(t0, t1) >= r.first - 1e-9 && std::max(t0, t1) <= r.second + 1e-9;
            }));
        }
    }
}

// The MPM back corner nearest the joint just touches the pin tile: 3.95 + 9.8 / tan(70.53 deg) from the seam.
TEST(PogoGeometry, TetrahedronSetsThePadsBackForTheMaleHousing)
{
    const chitos::params p;
    const double a = std::acos(1.0 / 3.0);
    const auto g = chitos::pogo_geometry(a, p);
    EXPECT_EQ(g.standoff, p.pogoStandoff);
    EXPECT_NEAR(g.pad_setback, 3.95 + 9.8 / std::tan(a), 1e-9);
    EXPECT_NEAR(g.riser_angle, M_PI - a, 1e-12);
}

// Across the joint: the whole male housing, back corners included, stays on the inner side of the pin tile.
TEST(PogoGeometry, EveryConvexDihedralKeepsTheMaleHousingInside)
{
    const chitos::params p;
    const double back = p.pogoStandoff + p.pogoMaleHeight;
    for (double deg = 20; deg <= 170; deg += 10) {
        const double a = deg * M_PI / 180;
        const auto g = chitos::pogo_geometry(a, p);
        EXPECT_GE((g.pad_setback - p.pogoHousingWidth / 2) * std::sin(a) - back * std::cos(a), -1e-9) << deg;
        EXPECT_GE(g.pin_setback, p.pogoHousingWidth / 2 - 1e-9) << deg;  // male footprint on its tile
        EXPECT_GE(g.standoff, p.pogoStandoff) << deg;
        if (deg <= 90) EXPECT_EQ(g.standoff, p.pogoStandoff) << deg;
        EXPECT_GE(g.pad_setback, p.pogoPadSetback) << deg;
    }
}

TEST(PogoGeometry, CubeJointSetsThePadsBackByHalfTheHousing)
{
    const chitos::params p;
    const auto g = chitos::pogo_geometry(M_PI / 2, p);
    EXPECT_NEAR(g.pad_setback, p.pogoHousingWidth / 2, 1e-12);
    EXPECT_NEAR(g.standoff, p.pogoStandoff, 1e-12);
    EXPECT_NEAR(g.pin_setback, g.standoff, 1e-12);
}

TEST(PogoGeometry, DihedralOfEveryTetrahedronJoint)
{
    const auto net = chitos::make_tet_net(60);
    for (const auto& j : chitos::net_joints(net))
        EXPECT_NEAR(chitos::dihedral_angle(net, j), std::acos(1.0 / 3.0), 1e-9);
}

chitos::net cube() { return chitos::fixtures::cube_net(60); }

TEST(PogoCube, EveryJointClosesHeadOn)
{
    const chitos::params p;
    const auto net = cube();
    const auto joints = chitos::net_joints(net);
    ASSERT_EQ(joints.size(), 12u);
    for (const auto& j : joints) EXPECT_NEAR(chitos::dihedral_angle(net, j), M_PI / 2, 1e-9);
    const auto set = chitos::pogo_candidates(net, p);
    for (int s = 0; s < 12; ++s) EXPECT_GE(connectors_on(set, s), 1) << "joint " << s;
    const auto g = chitos::pogo_geometry(M_PI / 2, p);
    for (const auto& c : set.connectors) EXPECT_NEAR(c.standoff, g.standoff, 1e-12);
    for (const auto& q : set.pairs) {
        EXPECT_LE(q.axis_angle, p.pogoMaxAxisAngle);
        EXPECT_GT(q.riser, 0.0);
        EXPECT_NEAR((q.meet - q.base).norm(), g.standoff, 1e-9);
        const auto& j = joints[q.seam];
        const int side = q.pad_face == j.face_a ? j.side_a : j.side_b;
        EXPECT_NEAR(dist_to_side(net.faces[q.pad_face], side, q.pad), g.pad_setback, 1e-9);
        EXPECT_TRUE(inside(net.faces[q.pin_face], q.pin));
    }
    for (std::size_t i = 0; i < set.connectors.size(); ++i)
        for (std::size_t j = i + 1; j < set.connectors.size(); ++j)
            EXPECT_FALSE(chitos::pogo_overlap(set.connectors[i], set.connectors[j], p));
}

TEST(PogoCube, JointsPastTheListTakeTheLastPinCount)
{
    chitos::params p;
    p.pogoPins = {2, 2, 2, 2, 2, 3};
    const auto set = chitos::pogo_candidates(cube(), p);
    for (const auto& c : set.connectors) EXPECT_EQ(c.pins, c.seam >= 5 ? 3 : 2) << "joint " << c.seam;
}

}  // namespace

namespace {

namespace fx = chitos::fixtures;

chitos::mesh scaled(chitos::mesh m, double by)
{
    for (auto& v : m.vertices) v *= by;
    return m;
}

// Prism over an outline given anticlockwise.
chitos::mesh prism(const std::vector<vec2>& outline, double height)
{
    const int n = static_cast<int>(outline.size());
    chitos::mesh m;
    m.faces.resize(2);
    for (const double z : {0.0, height})
        for (const vec2& p : outline) m.vertices.emplace_back(p.x(), p.y(), z);
    for (int k = 0; k < n; ++k) {
        m.faces[0].push_back(n - 1 - k);
        m.faces[1].push_back(n + k);
        m.faces.push_back({k, (k + 1) % n, n + (k + 1) % n, n + k});
    }
    return m;
}

bool inside_ring(const std::vector<vec2>& ring, const vec2& p)
{
    bool in = false;
    for (std::size_t i = 0; i < ring.size(); ++i) {
        const vec2& a = ring[i];
        const vec2& b = ring[(i + 1) % ring.size()];
        if ((a.y() > p.y()) != (b.y() > p.y()) && p.x() < a.x() + (b.x() - a.x()) * (p.y() - a.y()) / (b.y() - a.y())) in = !in;
    }
    return in;
}

// Every point round and across the housing's footprint lies on its tile.
void expect_on_tile(const chitos::face& f, const vec2& centre, const vec2& dir, double length, double width)
{
    const vec2 across{-dir.y(), dir.x()};
    for (int i = -20; i <= 20; ++i)
        for (int j = -4; j <= 4; ++j)
            EXPECT_TRUE(inside_ring(f.flat, centre + dir * (i / 20.0 * (length / 2 - 1e-6)) + across * (j / 4.0 * (width / 2 - 1e-6))))
                << "face " << f.id << " at " << i << " " << j;
}

void expect_housings_on_tiles(const chitos::net& net, const chitos::params& p)
{
    for (const auto& c : chitos::pogo_candidates(net, p).connectors) {
        expect_on_tile(net.faces[c.pin_face], c.male_centre, c.male_dir, c.length, c.male_width);
        expect_on_tile(net.faces[c.pad_face], c.female_centre, c.female_dir, c.female_length, p.pogoFemaleWidth);
    }
}

TEST(PogoMaxPins, FallsWithTheJointLength)
{
    const chitos::params p;
    int before = 5;
    for (const double edge : {70.0, 55.0, 50.0, 45.0, 40.0, 35.0, 10.0}) {
        const auto net = chitos::make_tet_net(edge);
        const int pins = chitos::max_pins(net, chitos::net_joints(net)[0], p);
        EXPECT_LE(pins, before) << edge;
        EXPECT_NE(pins, 1);
        before = pins;
    }
    EXPECT_EQ(before, 0);
    const auto net = chitos::make_tet_net(70);
    for (const auto& j : chitos::net_joints(net)) EXPECT_EQ(chitos::max_pins(net, j, p), 5);
}

// A cube joint holds a housing between the corner insets: 2 pins need 18.9 + 12 mm, 5 pins 26.4 + 12 mm.
TEST(PogoMaxPins, CubeJointHoldsWhatItsLengthAllows)
{
    const chitos::params p;
    for (const auto& [edge, pins] : {std::pair{30.8, 0}, {31.0, 2}, {33.3, 2}, {33.5, 3}, {38.3, 4}, {38.5, 5}}) {
        const auto net = fx::loose_net(fx::box({0, 0, 0}, {edge, edge, edge}));
        for (const auto& j : chitos::net_joints(net)) EXPECT_EQ(chitos::max_pins(net, j, p), pins) << edge;
    }
}

// Files keep few decimals; on a sharp joint the housing lies right against the tile, with nothing to spare.
TEST(PogoMaxPins, DoesNotDependOnTheRoundingOfAFile)
{
    const chitos::params p;
    for (const double decimals : {1e6, 1e4, 1e3}) {
        std::vector<chitos::pattern_tile> pattern;
        for (const auto& f : chitos::make_tet_net(70).faces) pattern.push_back({f.flat, f.folded});
        const auto rounded = [&](double v) { return std::round(v * decimals) / decimals; };
        for (auto& t : pattern) {
            for (auto& c : t.flat) c = c.unaryExpr(rounded);
            for (auto& c : t.folded) c = c.unaryExpr(rounded);
        }
        const auto net = chitos::net_from_pattern(pattern);
        for (const auto& j : chitos::net_joints(net)) EXPECT_EQ(chitos::max_pins(net, j, p), 5) << decimals;
    }
}

TEST(PogoMaxPins, IgnoresTheChosenPinCounts)
{
    chitos::params p;
    p.pogoPins = {2};
    const auto net = chitos::make_tet_net(70);
    EXPECT_EQ(chitos::max_pins(net, chitos::net_joints(net)[4], p), 5);
}

// The box's top is two tiles in one plane.
TEST(PogoJoints, FlatJointGetsNoHousing)
{
    chitos::mesh m;
    for (const double z : {0.0, 60.0})
        for (const auto& [x, y] : {std::pair{0.0, 0.0}, {60.0, 0.0}, {120.0, 0.0}, {120.0, 60.0}, {60.0, 60.0}, {0.0, 60.0}})
            m.vertices.emplace_back(x, y, z);
    m.faces = {{5, 4, 3, 2, 1, 0}, {6, 7, 10, 11}, {7, 8, 9, 10}, {0, 1, 2, 8, 7, 6}, {2, 3, 9, 8}, {3, 4, 5, 11, 10, 9}, {5, 0, 6, 11}};
    const auto net = fx::loose_net(m);
    const chitos::params p;
    const auto joints = chitos::net_joints(net);
    const auto set = chitos::pogo_candidates(net, p);
    int flat = 0;
    for (std::size_t i = 0; i < joints.size(); ++i) {
        const bool is_flat = std::abs(chitos::dihedral_angle(net, joints[i]) - M_PI) < 1e-6;
        flat += is_flat ? 1 : 0;
        EXPECT_EQ(chitos::max_pins(net, joints[i], p) == 0, is_flat) << "joint " << i;
        EXPECT_EQ(connectors_on(set, static_cast<int>(i)) == 0, is_flat) << "joint " << i;
    }
    EXPECT_EQ(flat, 1);
}

// A joint this flat would need the female housing on a spacer longer than its tile.
TEST(PogoJoints, NearlyFlatJointGetsNoHousing)
{
    const auto ridge_pins = [](double dihedral) {
        const double rise = 60 / std::tan(dihedral / 2);
        const auto net = fx::loose_net(prism({{0, 0}, {120, 0}, {120, 30}, {60, 30 + rise}, {0, 30}}, 60));
        for (const auto& j : chitos::net_joints(net))
            if (std::abs(chitos::dihedral_angle(net, j) - dihedral) < 1e-6) return chitos::max_pins(net, j, any_angle());
        return -1;
    };
    EXPECT_EQ(ridge_pins(175 * M_PI / 180), 0);
    EXPECT_EQ(ridge_pins(150 * M_PI / 180), 5);
}

TEST(PogoJoints, ReflexJointGetsNoHousing)
{
    const auto net = fx::loose_net(scaled(fx::l_prism(), 60));
    const auto p = any_angle();
    int reflex = 0;
    for (const auto& j : chitos::net_joints(net)) {
        const bool inward = chitos::dihedral_angle(net, j) > M_PI + 1e-6;
        reflex += inward ? 1 : 0;
        EXPECT_EQ(chitos::max_pins(net, j, p), inward ? 0 : 5);
    }
    EXPECT_EQ(reflex, 1);
    expect_housings_on_tiles(net, p);
}

TEST(PogoJoints, GeometryStaysFiniteForEveryAngle)
{
    const chitos::params p;
    for (int deg = 0; deg <= 360; ++deg) {
        const auto g = chitos::pogo_geometry(deg * M_PI / 180, p);
        for (const double v : {g.standoff, g.pad_setback, g.pin_setback}) EXPECT_LT(std::abs(v), 1e6) << deg;
    }
}

TEST(PogoJoints, OpenSidesAreNotJoints)
{
    const auto net = fx::loose_net(scaled(fx::open_box(), 60));
    EXPECT_EQ(chitos::net_joints(net).size(), 8u);
    const chitos::params p;
    for (const auto& j : chitos::net_joints(net)) EXPECT_EQ(chitos::max_pins(net, j, p), 5);
}

// The strip right of x = 40 is narrower than a housing, so the long bottom joint has room only on the left.
TEST(PogoJoints, HousingsKeepToANonConvexTile)
{
    const auto net = fx::loose_net(prism({{0, 0}, {90, 0}, {90, 6}, {42, 6}, {42, 60}, {0, 60}}, 60));
    for (const int pins : {2, 5}) {
        chitos::params p;
        p.pogoPins = {pins};
        expect_housings_on_tiles(net, p);
    }
    const chitos::params p;
    const auto joints = chitos::net_joints(net);
    int long_joints = 0;
    for (const auto& j : joints) {
        const auto& a = net.faces[j.face_a];
        if (a.side_length(j.side_a) < 89) continue;
        ++long_joints;
        EXPECT_EQ(chitos::max_pins(net, j, p), 5);
    }
    EXPECT_EQ(long_joints, 2);
}

// The corner of a tetrahedron's tile is sharp enough to push a housing at the inset over its side.
TEST(PogoJoints, HousingsKeepToATriangle)
{
    for (const int pins : {2, 5}) {
        chitos::params p;
        p.pogoPins = {pins};
        expect_housings_on_tiles(chitos::make_tet_net(p.L), p);
    }
}

// Cuts a leaf tile off the tree, as if it had been laid out on a sheet of its own.
chitos::net with_loose_leaf(chitos::net net)
{
    auto& leaf = net.faces[net.fold_order.front()];
    const int side = *leaf.hinge_side;
    const auto to = leaf.sides[side];
    leaf.sides[side].kind = net.faces[to.partner_face].sides[to.partner_side].kind = chitos::side_kind::seam;
    net.seams.push_back({leaf.id, side, to.partner_face, to.partner_side});
    std::erase_if(net.hinges, [&](const auto& h) { return h.child == leaf.id; });
    net.fold_order.erase(net.fold_order.begin());
    leaf.parent = -1;
    leaf.sheet = 1;
    leaf.hinge_side.reset();
    leaf.fold_angle = 0;
    return net;
}

TEST(PogoJoints, JointsBetweenSheetsCloseStraight)
{
    const chitos::params p;
    const auto net = with_loose_leaf(cube());
    const auto joints = chitos::net_joints(net);
    const auto set = chitos::pogo_candidates(net, p);
    int across = 0;
    for (std::size_t i = 0; i < joints.size(); ++i) {
        const auto& j = joints[i];
        if (net.faces[j.face_a].sheet == net.faces[j.face_b].sheet) continue;
        ++across;
        EXPECT_EQ(chitos::max_pins(net, j, p), 5);
        EXPECT_GE(connectors_on(set, static_cast<int>(i)), 1);
        for (const auto& q : set.pairs)
            if (q.seam == static_cast<int>(i)) EXPECT_EQ(q.axis_angle, 0);
    }
    EXPECT_EQ(across, 4);
}

}  // namespace

namespace {

// Two tiles on one hinge, folded to an inside angle.
chitos::net hinged(double dihedral, double length, double depth)
{
    const double x = depth * std::cos(dihedral);
    const double z = -depth * std::sin(dihedral);
    return chitos::net_from_pattern({{{{0, 0}, {depth, 0}, {depth, length}, {0, length}}, {{0, 0, 0}, {depth, 0, 0}, {depth, length, 0}, {0, length, 0}}},
                                     {{{0, 0}, {0, length}, {-depth, length}, {-depth, 0}}, {{0, 0, 0}, {0, length, 0}, {x, length, z}, {x, 0, z}}}});
}

constexpr double degree = M_PI / 180;
using chitos::tail_hole;

std::vector<chitos::net> nets_of_every_angle()
{
    std::vector<chitos::net> out{chitos::make_tet_net(70), cube()};
    for (const double deg : {40, 55, 70, 80, 90, 100, 110, 125, 140, 160}) out.push_back(hinged(deg * degree, 90, 90));
    return out;
}

// Towards the back of the male housing.
chitos::vec3 pin_axis(const chitos::pogo_pair& q) { return (q.base - q.meet).normalized(); }

// Each hole is straight below the tail's exit from the back of the housing, seen along the pin tile's normal. Where
// the housing would cover it there, it is further out from the joint, just clear.
TEST(PogoTails, HoleLiesUnderTheTailsExitOrJustClearOfTheHousing)
{
    const chitos::params p;
    int moved = 0;
    for (const auto& net : nets_of_every_angle()) {
        const auto joints = chitos::net_joints(net);
        const auto set = chitos::pogo_candidates(net, p);
        ASSERT_FALSE(set.pairs.empty());
        for (const auto& q : set.pairs) {
            const auto& j = joints[q.seam];
            const double angle = chitos::dihedral_angle(net, j);
            SCOPED_TRACE(angle / degree);
            const auto& f = net.faces[q.pin_face];
            const vec2 along = f.flat[((j.face_a == q.pin_face ? j.side_a : j.side_b) + 1) % f.corners()] -
                               f.flat[j.face_a == q.pin_face ? j.side_a : j.side_b];
            const vec2 away = vec2{-along.y(), along.x()}.normalized();
            const chitos::vec3 exit = f.rotation.transpose() * (q.base + p.pogoMaleHeight * pin_axis(q) - f.offset);
            EXPECT_GT(q.riser, 0);
            EXPECT_NEAR(exit.z(), -q.riser, 1e-9);
            const double back_edge = -p.pogoHousingWidth / 2 * std::cos(angle);  // the one next to the tile
            const bool covered = back_edge > -tail_hole / 2;
            const double out = covered ? back_edge + p.pogoConnectorGap + tail_hole / 2 : 0;
            EXPECT_NEAR((q.pin - exit.head<2>() - out * away).norm(), 0, 1e-9);
            moved += covered ? 1 : 0;
        }
    }
    EXPECT_GT(moved, 0);
}

TEST(PogoTails, HolesKeepOffTheTilesEdge)
{
    const chitos::params p;
    const auto pins = [&](double depth) {
        const auto net = hinged(90 * degree, 90, depth);
        return chitos::max_pins(net, chitos::net_joints(net).front(), p);
    };
    const double hole = chitos::pogo_geometry(90 * degree, p).hole_setback;
    EXPECT_EQ(pins(hole + p.holeEdgeClearance + 0.01), 5);
    EXPECT_EQ(pins(hole + p.holeEdgeClearance - 0.01), 0);
}

// Tiles in a row, bent along a profile that has their inner side on its right; the first one listed is the root.
chitos::net bent(const std::vector<vec2>& profile, int root, double length)
{
    std::vector<chitos::pattern_tile> tiles;
    double from = 0;
    for (std::size_t i = 0; i + 1 < profile.size(); ++i) {
        const vec2& a = profile[i];
        const vec2& b = profile[i + 1];
        const double to = from + (b - a).norm();
        chitos::pattern_tile& t = tiles.emplace_back();
        t.flat = {{from, 0}, {to, 0}, {to, length}, {from, length}};
        t.folded = {{a.x(), 0, a.y()}, {b.x(), 0, b.y()}, {b.x(), length, b.y()}, {a.x(), length, a.y()}};
        from = to;
    }
    std::rotate(tiles.begin(), tiles.begin() + root, tiles.end());
    return chitos::net_from_pattern(tiles);
}

chitos::net tube(double wide, double narrow, double length)
{
    return bent({{wide, -narrow}, {0, -narrow}, {0, 0}, {wide, 0}, {wide, -narrow}}, 2, length);
}

chitos::net channel(double depth, double width, double length)
{
    return bent({{0, -depth}, {0, 0}, {width, 0}, {width, -depth}}, 0, length);
}

// The tails of both long joints of a narrow side come through it, those of one row facing the other's.
TEST(PogoTails, HolesOfTwoConnectorsKeepApart)
{
    const chitos::params p;
    int close = 0;
    for (double width = 24; width < 27; width += 0.05) {
        SCOPED_TRACE(width);
        const auto set = chitos::pogo_candidates(tube(120, width, 90), p);
        for (const auto& a : set.pairs)
            for (const auto& b : set.pairs)
                if (a.seam < b.seam && a.pin_face == b.pin_face) {
                    EXPECT_GE((a.pin - b.pin).norm(), tail_hole + p.holeWeb - 1e-9);
                    close += (a.pin - b.pin).norm() < 3 ? 1 : 0;
                }
    }
    EXPECT_GT(close, 0);
}

double gap_to_box(const vec2& centre, const vec2& dir, double length, double width, const vec2& q)
{
    const vec2 r = q - centre;
    const double u = std::max(0.0, std::abs(r.dot(dir)) - length / 2);
    const double v = std::max(0.0, std::abs(cross2(dir, r)) - width / 2);
    return std::hypot(u, v);
}

TEST(PogoTails, HolesKeepClearOfOtherHousings)
{
    const chitos::params p;
    double male = 100;
    double female = 100;
    for (double width = 18; width < 25; width += 0.05)
        for (const auto& net : {tube(120, width, 90), channel(60, width, 90), tube(width, width, 90)}) {
            const auto set = chitos::pogo_candidates(net, p);
            for (const auto& q : set.pairs)
                for (const auto& c : set.connectors) {
                    if (&set.connectors[q.connector] == &c) continue;
                    const vec2 away = (c.male_holes - c.male_centre).normalized();
                    const vec2 housing = c.male_centre - away * ((c.male_width - c.male_housing) / 2);
                    if (q.pin_face == c.pin_face)
                        male = std::min(male, gap_to_box(housing, c.male_dir, c.length, c.male_housing, q.pin));
                    if (q.pin_face == c.pad_face)
                        female = std::min(female, gap_to_box(c.female_centre, c.female_dir, c.female_length, p.pogoFemaleWidth, q.pin));
                }
        }
    for (const double gap : {male, female}) {
        EXPECT_GE(gap, p.pogoConnectorGap + tail_hole / 2 - 1e-9);
        EXPECT_LT(gap, 2);
    }
}

// The holes beyond a housing are only as wide as its pins, so a neighbour's end may lie beside them.
TEST(PogoTails, SmallCubeStillTakesAConnectorOnEveryJoint)
{
    const auto set = chitos::pogo_candidates(fx::loose_net(fx::box({0, 0, 0}, {42, 42, 42})), chitos::params{});
    for (int s = 0; s < 12; ++s) EXPECT_GE(connectors_on(set, s), 1) << "joint " << s;
}

// Seen along the pin tile's normal, the housing's corners and the tail holes just fill what the connector covers.
TEST(PogoTails, MaleSideCoversTheTiltedHousingAndItsTails)
{
    const chitos::params p;
    for (const auto& net : nets_of_every_angle()) {
        const auto set = chitos::pogo_candidates(net, p);
        for (const auto& c : set.connectors) {
            SCOPED_TRACE(chitos::dihedral_angle(net, chitos::net_joints(net)[c.seam]) / degree);
            const auto& f = net.faces[c.pin_face];
            const auto& pad = net.faces[c.pad_face];
            const auto& first = set.pairs[c.pairs.front()];
            const chitos::vec3 back = p.pogoMaleHeight * pin_axis(first);
            const chitos::vec3 middle = (first.base + set.pairs[c.pairs.back()].base) / 2;
            const chitos::vec3 row = pad.rotation * chitos::vec3(c.female_dir.x(), c.female_dir.y(), 0);
            const chitos::vec3 across = row.cross(pin_axis(first));
            std::vector<vec2> outline;
            for (const double u : {-c.length / 2, c.length / 2})
                for (const double v : {-p.pogoHousingWidth / 2, p.pogoHousingWidth / 2})
                    for (const double z : {0.0, 1.0})
                        outline.push_back((f.rotation.transpose() * (middle + u * row + v * across + z * back - f.offset)).head<2>());
            const vec2 side{-c.male_dir.y(), c.male_dir.x()};
            for (const int i : c.pairs)
                for (const double r : {-tail_hole / 2, tail_hole / 2}) outline.push_back(set.pairs[i].pin + r * side);
            double along = 0;
            double low = 0;
            double high = 0;
            for (const vec2& q : outline) {
                EXPECT_TRUE(chitos::pogo_covers(c, c.pin_face, q, 1e-9, p));
                along = std::max(along, std::abs((q - c.male_centre).dot(c.male_dir)));
                low = std::min(low, (q - c.male_centre).dot(side));
                high = std::max(high, (q - c.male_centre).dot(side));
            }
            EXPECT_NEAR(along, c.length / 2, 1e-9);
            EXPECT_NEAR(high, c.male_width / 2, 1e-9);
            EXPECT_NEAR(low, -c.male_width / 2, 1e-9);
        }
    }
}

}  // namespace
