#include <gtest/gtest.h>

#include <array>
#include <cmath>
#include <vector>

#include <Eigen/Geometry>

#include "geometry/net.hpp"
#include "parts/pogo.hpp"
#include "fixtures/mesh_fixtures.hpp"

namespace {

using chitos::side_kind;

constexpr double tol = 1e-9;

TEST(TetNet, FlapsHangFromTheCentreAndFoldInIdOrder)
{
    const auto net = chitos::make_tet_net(60);
    EXPECT_EQ(net.faces[0].parent, -1);
    EXPECT_FALSE(net.faces[0].hinge_side);
    for (int f = 1; f < 4; ++f) EXPECT_EQ(net.faces[f].parent, 0);
    for (int f = 1; f < 4; ++f) EXPECT_EQ(net.faces[f].hinge_side, 1);
    EXPECT_EQ(net.fold_order, (std::vector<int>{1, 2, 3}));
    EXPECT_EQ(net.closing_fold(1, 2), 2);
    EXPECT_EQ(net.closing_fold(3, 1), 3);
    EXPECT_EQ(net.closing_fold(0, 2), 2);
}

// The layout and poses the tetrahedron always had: one big triangle, flaps turned down about their hinges.
TEST(TetNet, KeepsItsLayoutAndPoses)
{
    const double L = 60;
    const auto net = chitos::make_tet_net(L);
    const std::array<chitos::vec2, 3> big{chitos::vec2{0, 0}, chitos::vec2{2 * L, 0}, chitos::vec2{L, std::sqrt(3.0) * L}};
    std::array<chitos::vec2, 3> mid;
    for (int i = 0; i < 3; ++i) mid[i] = (big[i] + big[(i + 1) % 3]) / 2;
    for (int k = 0; k < 3; ++k) EXPECT_NEAR((net.faces[0].flat[k] - mid[k]).norm(), 0, tol);
    EXPECT_TRUE(net.faces[0].rotation.isIdentity(tol));
    EXPECT_NEAR(net.faces[0].offset.norm(), 0, tol);
    const double angle = -(M_PI - std::acos(1.0 / 3.0));
    for (int i = 0; i < 3; ++i) {
        const auto& f = net.faces[1 + i];
        const int prev = (i + 2) % 3;
        EXPECT_NEAR((f.flat[0] - big[i]).norm(), 0, tol);
        EXPECT_NEAR((f.flat[1] - mid[i]).norm(), 0, tol);
        EXPECT_NEAR((f.flat[2] - mid[prev]).norm(), 0, tol);
        const chitos::vec3 a{mid[i].x(), mid[i].y(), 0};
        const chitos::vec3 axis = chitos::vec3{mid[prev].x() - a.x(), mid[prev].y() - a.y(), 0}.normalized();
        const Eigen::Matrix3d r = Eigen::AngleAxisd{angle, axis}.toRotationMatrix();
        EXPECT_NEAR((f.rotation - r).norm(), 0, tol);
        EXPECT_NEAR((f.offset - (a - r * a)).norm(), 0, tol);
        EXPECT_NEAR(f.fold_angle, angle, tol);
        EXPECT_EQ(f.sides[0].kind, side_kind::seam);
        EXPECT_EQ(f.sides[0].partner_face, 1 + (i + 1) % 3);
        EXPECT_EQ(f.sides[2].partner_face, 1 + prev);
    }
}

TEST(TetNet, IsConsistent) { chitos::fixtures::expect_valid_net(chitos::make_tet_net(60)); }

TEST(CubeNet, HangsFiveTilesFromTheFirst)
{
    const auto net = chitos::fixtures::cube_net(60);
    ASSERT_EQ(net.faces.size(), 6u);
    EXPECT_EQ(chitos::fixtures::count_joints(net, true), 5);
    EXPECT_EQ(chitos::fixtures::count_joints(net, false), 7);
    EXPECT_EQ(net.faces[0].parent, -1);
    for (std::size_t f = 1; f < net.faces.size(); ++f) {
        ASSERT_TRUE(net.faces[f].hinge_side);
        EXPECT_EQ(net.faces[f].sides[*net.faces[f].hinge_side].partner_face, net.faces[f].parent);
        EXPECT_NEAR(std::abs(net.faces[f].fold_angle), M_PI / 2, 1e-9);
    }
    for (const auto& f : net.faces) {
        ASSERT_EQ(f.corners(), 4);
        for (int k = 0; k < 4; ++k) EXPECT_NEAR(f.side_length(k), 60, 1e-9);
    }
    chitos::fixtures::expect_valid_net(net);
}

TEST(CubeNet, RootLiesFlatAndTopsFaceOutward)
{
    const auto net = chitos::fixtures::cube_net(60);
    const auto& root = net.faces[0];
    EXPECT_TRUE(root.rotation.isIdentity(1e-12));
    EXPECT_NEAR(root.offset.norm(), 0, 1e-12);
    for (const auto& p : root.folded) EXPECT_NEAR(p.z(), 0, 1e-9);
    chitos::vec3 solid = chitos::vec3::Zero();
    int count = 0;
    for (const auto& f : net.faces)
        for (const auto& p : f.folded) {
            solid += p;
            ++count;
        }
    solid /= count;
    for (const auto& f : net.faces) {
        const chitos::vec3 normal = f.rotation * chitos::vec3::UnitZ();
        EXPECT_GT(normal.dot(f.to_folded(f.centroid()) - solid), 0) << "face " << f.id;
    }
}

TEST(CubeNet, ClosingFoldIsTheLastFoldBetweenTwoFaces)
{
    const auto net = chitos::fixtures::cube_net(60);
    for (const auto& s : chitos::net_joints(net)) {
        const int c = net.closing_fold(s.face_a, s.face_b);
        if (s.hinge) EXPECT_EQ(c, s.face_b);
        EXPECT_NE(c, 0);
        EXPECT_NE(net.in_subtree(s.face_a, c), net.in_subtree(s.face_b, c));
    }
}

TEST(Net, AHingeThatStaysFlatClosesNothing)
{
    chitos::net net;
    net.faces.resize(3);
    for (int f = 0; f < 3; ++f) {
        net.faces[f].id = f;
        net.faces[f].parent = f - 1;
    }
    net.faces[1].fold_angle = 1e-7;
    net.faces[2].fold_angle = M_PI / 2;
    net.fold_order = {2, 1};
    EXPECT_EQ(net.closing_fold(0, 2), 2);
    EXPECT_EQ(net.closing_fold(0, 1), 1);
}

}  // namespace
