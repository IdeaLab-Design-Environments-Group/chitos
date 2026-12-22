#include <gtest/gtest.h>

#include <stdexcept>

#include "mesh_fixtures.hpp"

namespace {

using chitos::side_kind;
using chitos::unfold;
namespace fx = chitos::fixtures;

TEST(Unfold, CubeStaysOneSheet)
{
    const auto net = unfold(fx::box({0, 0, 0}, {60, 60, 60}));
    fx::expect_valid_net(net);
    EXPECT_EQ(net.faces.size(), 6u);
    EXPECT_EQ(fx::count_sheets(net), 1);
    EXPECT_NEAR(fx::folded_volume(net), 60.0 * 60 * 60, 1e-6);
}

TEST(Unfold, NonConvexFacesAreAllowed)
{
    const auto net = unfold(fx::l_prism());
    fx::expect_valid_net(net);
    EXPECT_EQ(net.faces.size(), 8u);
    EXPECT_EQ(fx::count_sheets(net), 1);
    EXPECT_NEAR(fx::folded_volume(net), 3, 1e-9);
}

TEST(Unfold, OpenEdgesAreBoundary)
{
    const auto net = unfold(fx::open_box());
    fx::expect_valid_net(net);
    EXPECT_EQ(net.faces.size(), 5u);
    EXPECT_EQ(fx::count_sides(net, side_kind::boundary), 4);
}

// The triangles round the middle vertex add up to more than a full turn, so no single sheet holds them all.
TEST(Unfold, SplitsIntoTwoSheetsWhenOneMustOverlap)
{
    const auto net = unfold(fx::saddle());
    fx::expect_valid_net(net);
    EXPECT_EQ(net.faces.size(), 8u);
    EXPECT_EQ(fx::count_sheets(net), 2);
    for (const auto& f : net.faces)
        if (f.sheet > 0 && f.parent < 0) EXPECT_FALSE(f.rotation.isIdentity(1e-3));
}

TEST(Unfold, SeparatePiecesTakeASheetEach)
{
    const auto cube = fx::box({0, 0, 0}, {1, 1, 1});
    const auto net = unfold(fx::joined(cube, fx::moved(cube, {3, 0, 0})));
    fx::expect_valid_net(net);
    EXPECT_EQ(net.faces.size(), 12u);
    EXPECT_EQ(fx::count_sheets(net), 2);
    EXPECT_NEAR(fx::folded_volume(net), 2, 1e-9);
}

TEST(Unfold, NoFoldJoinsTilesOfDifferentSheets)
{
    const auto net = unfold(fx::saddle());
    int across = 0;
    for (const auto& s : net.seams) {
        const bool same = net.faces[s.face_a].sheet == net.faces[s.face_b].sheet;
        if (same) continue;
        ++across;
        EXPECT_EQ(net.closing_fold(s.face_a, s.face_b), -1);
        EXPECT_EQ(net.closing_fold(s.face_b, s.face_a), -1);
    }
    EXPECT_GT(across, 0);
    for (const auto& h : net.hinges) EXPECT_EQ(net.closing_fold(h.parent, h.child), h.child);
}

TEST(Unfold, SameMeshSameNet)
{
    const auto a = unfold(fx::saddle());
    const auto b = unfold(fx::saddle());
    ASSERT_EQ(a.faces.size(), b.faces.size());
    for (std::size_t i = 0; i < a.faces.size(); ++i) EXPECT_EQ(a.faces[i].flat, b.faces[i].flat);
}

TEST(Unfold, RejectsFacesItCannotLayFlat)
{
    auto bent = fx::box({0, 0, 0}, {1, 1, 1});
    bent.vertices[6].z() += 0.2;
    EXPECT_THROW(unfold(bent), std::runtime_error);

    chitos::mesh bow_tie;
    bow_tie.vertices = {{0, 0, 0}, {2, 0, 0}, {0, 1, 0}, {1, 1, 0}};
    bow_tie.faces = {{0, 1, 2, 3}};
    EXPECT_THROW(unfold(bow_tie), std::runtime_error);

    EXPECT_THROW(unfold(fx::inside_out(fx::box({0, 0, 0}, {1, 1, 1}))), std::runtime_error);
    EXPECT_THROW(unfold(chitos::mesh{}), std::runtime_error);
}

}  // namespace
