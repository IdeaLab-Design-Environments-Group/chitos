#include <gtest/gtest.h>

#include <algorithm>
#include <array>
#include <cmath>
#include <limits>
#include <map>
#include <random>
#include <stdexcept>
#include <string>
#include <utility>
#include <vector>

#include <Eigen/Geometry>

#include "fixtures/mesh_fixtures.hpp"

namespace {

using chitos::mesh;
using chitos::side_kind;
using chitos::vec3;
namespace fx = chitos::fixtures;

// The surface with its joints found.
struct joined_tiles {
    chitos::net net;
    std::vector<std::string> notes;
};

joined_tiles joined(const mesh& m, const chitos::tile_options& o)
{
    auto surface = chitos::make_tiles(m, o);
    return {fx::loose_net(std::move(surface.tiles)), std::move(surface.notes)};
}

mesh unit_cube() { return fx::box({0, 0, 0}, {1, 1, 1}); }

mesh tetrahedron()
{
    mesh m;
    m.vertices = {{1, 1, 1}, {1, -1, -1}, {-1, 1, -1}, {-1, -1, 1}};
    m.faces = {{0, 1, 2}, {0, 3, 1}, {0, 2, 3}, {1, 3, 2}};
    return m;
}

bool noted(const joined_tiles& t, const std::string& word)
{
    return std::any_of(t.notes.begin(), t.notes.end(), [&](const std::string& n) { return n.find(word) != std::string::npos; });
}

// Folded volume as a share of the cube on the longest side.
double relative_volume(const joined_tiles& t) { return fx::folded_volume(t.net) / std::pow(fx::longest_side(t.net), 3); }

TEST(MakeTiles, EachTileLiesInItsOwnPlane)
{
    for (const auto& t : chitos::make_tiles(fx::soup(fx::l_prism()), {70, 12}).tiles) {
        ASSERT_EQ(t.flat.size(), t.folded.size());
        EXPECT_EQ(t.flat[0], chitos::vec2(0, 0));
        EXPECT_GT(t.flat[1].x(), 0);
        EXPECT_NEAR(t.flat[1].y(), 0, 1e-9);
        for (std::size_t i = 0; i < t.flat.size(); ++i)
            for (std::size_t j = 0; j < i; ++j)
                EXPECT_NEAR((t.flat[i] - t.flat[j]).norm(), (t.folded[i] - t.folded[j]).norm(), 1e-9);
    }
}

TEST(MakeTiles, TetrahedronHasFourTiles)
{
    const auto t = joined(fx::soup(tetrahedron()), {70, 12});
    fx::expect_valid_net(t.net);
    EXPECT_EQ(t.net.faces.size(), 4u);
    EXPECT_EQ(fx::count_pieces(t.net), 1);
    EXPECT_EQ(fx::count_sides(t.net, side_kind::boundary), 0);
    EXPECT_NEAR(fx::longest_side(t.net), 70, 1e-9);
    EXPECT_NEAR(relative_volume(t), 1 / (6 * std::sqrt(2.0)), 1e-9);
}

TEST(MakeTiles, TwelveTrianglesOfACubeAreSixSquares)
{
    const auto t = joined(fx::soup(unit_cube()), {70, 12});
    fx::expect_valid_net(t.net);
    ASSERT_EQ(t.net.faces.size(), 6u);
    for (const auto& f : t.net.faces) {
        EXPECT_EQ(f.corners(), 4);
        for (int k = 0; k < f.corners(); ++k) EXPECT_NEAR(f.side_length(k), 70, 1e-9);
    }
    EXPECT_NEAR(relative_volume(t), 1, 1e-9);
}

// Every STL repeats its vertices, so only corners that did not quite meet are worth telling.
TEST(MakeTiles, NotesOnlyVerticesThatDidNotMeet)
{
    EXPECT_TRUE(joined(fx::soup(unit_cube()), {70, 12}).notes.empty());
    mesh loose = fx::soup(unit_cube());
    loose.vertices[4].x() += 5e-6;
    const auto t = joined(loose, {70, 12});
    EXPECT_EQ(t.notes, std::vector<std::string>{"closed small gaps at 1 vertices"});
    EXPECT_EQ(t.net.faces.size(), 6u);
}

TEST(MakeTiles, SubdividedCubeKeepsItsShape)
{
    const auto t = joined(fx::refined(fx::soup(unit_cube()), 3), {70, 6});
    fx::expect_valid_net(t.net);
    EXPECT_EQ(t.net.faces.size(), 6u);
    for (const auto& f : t.net.faces) EXPECT_EQ(f.corners(), 4);
    EXPECT_NEAR(relative_volume(t), 1, 1e-9);
    EXPECT_FALSE(noted(t, "simplif"));
}

TEST(MakeTiles, LShapedPrismHasNonConvexTiles)
{
    const auto t = joined(fx::soup(fx::l_prism()), {70, 12});
    fx::expect_valid_net(t.net);
    EXPECT_EQ(t.net.faces.size(), 8u);
    EXPECT_EQ(std::count_if(t.net.faces.begin(), t.net.faces.end(), [](const auto& f) { return f.corners() == 6; }), 2);
    EXPECT_NEAR(relative_volume(t), 3.0 / 8, 1e-9);
}

TEST(MakeTiles, OpenBoxKeepsItsRim)
{
    const auto t = joined(fx::soup(fx::open_box()), {70, 12});
    fx::expect_valid_net(t.net);
    EXPECT_EQ(t.net.faces.size(), 5u);
    EXPECT_EQ(fx::count_sides(t.net, side_kind::boundary), 4);
}

// A corner on one tile's straight side stays where two other tiles meet there.
TEST(MakeTiles, KeepsAStraightCornerItsNeighboursNeed)
{
    const auto t = joined(fx::soup(fx::half_ramp()), {70, 12});
    fx::expect_valid_net(t.net);
    EXPECT_EQ(t.net.faces.size(), 8u);
    EXPECT_EQ(std::count_if(t.net.faces.begin(), t.net.faces.end(), [](const auto& f) { return f.corners() == 5; }), 1);
    EXPECT_EQ(fx::count_sides(t.net, side_kind::boundary), 0);
}

TEST(MakeTiles, TurnsAnInsideOutMeshRight)
{
    for (const mesh& m : {fx::inside_out(fx::soup(unit_cube())), fx::inside_out(fx::soup(fx::open_box()))}) {
        const auto t = joined(m, {70, 12});
        fx::expect_valid_net(t.net);
        EXPECT_TRUE(noted(t, "inside out"));
        // outsides point away from the middle of the box
        chitos::vec3 middle = chitos::vec3::Zero();
        for (const auto& f : t.net.faces) middle += f.to_folded(f.centroid()) / static_cast<double>(t.net.faces.size());
        for (const auto& f : t.net.faces)
            EXPECT_GT((f.to_folded(f.centroid()) - middle).dot(f.rotation * chitos::vec3::UnitZ()), 0);
    }
}

TEST(MakeTiles, TurnsMixedFacesTheSameWay)
{
    mesh m = fx::soup(unit_cube());
    for (std::size_t i = 0; i < m.faces.size(); i += 3) std::reverse(m.faces[i].begin(), m.faces[i].end());
    const auto t = joined(m, {70, 12});
    fx::expect_valid_net(t.net);
    EXPECT_EQ(t.net.faces.size(), 6u);
    EXPECT_NEAR(relative_volume(t), 1, 1e-9);
}

TEST(MakeTiles, DropsEmptyAndRepeatedFaces)
{
    mesh m = unit_cube();
    m.faces.push_back(m.faces[2]);
    m.faces.push_back({0, 1, 1});
    m.faces.push_back({0, 1, 0});
    const auto t = joined(m, {70, 12});
    fx::expect_valid_net(t.net);
    EXPECT_EQ(t.net.faces.size(), 6u);
    EXPECT_EQ(fx::count_sides(t.net, side_kind::boundary), 0);
    EXPECT_TRUE(noted(t, "dropped 3"));
}

// One face stops half way along its neighbour's edge, with and without a sliver filling the gap.
TEST(MakeTiles, JoinsEdgesThatMeetHalfWay)
{
    mesh m = unit_cube();
    m.vertices.emplace_back(0.5, 0, 0);
    m.faces[2] = {8, 1, 5, 4};
    m.faces.push_back({0, 8, 4});
    for (const bool sliver : {false, true}) {
        if (sliver) m.faces.push_back({0, 1, 8});
        const auto t = joined(m, {70, 12});
        fx::expect_valid_net(t.net);
        EXPECT_EQ(t.net.faces.size(), 6u);
        EXPECT_EQ(fx::count_sides(t.net, side_kind::boundary), 0);
    }
}

TEST(MakeTiles, FinOnAnEdgeIsCutOff)
{
    mesh m = unit_cube();
    m.vertices.emplace_back(0.5, -1, 1);
    m.faces.push_back({4, 5, 8});
    const auto t = joined(fx::soup(m), {70, 12});
    fx::expect_valid_net(t.net);
    EXPECT_EQ(t.net.faces.size(), 7u);
    EXPECT_TRUE(noted(t, "three or more"));
}

TEST(MakeTiles, PagesOfABookComeApart)
{
    mesh m;
    m.vertices = {{0, 0, 0}, {0, 0, 1}, {1, 0, 0}, {-1, 0.5, 0}, {-1, -0.5, 0}};
    m.faces = {{0, 1, 2}, {0, 1, 3}, {0, 1, 4}};
    const auto t = joined(m, {70, 12});
    fx::expect_valid_net(t.net);
    EXPECT_EQ(t.net.faces.size(), 3u);
    EXPECT_EQ(fx::count_pieces(t.net), 3);
    EXPECT_EQ(fx::count_sides(t.net, side_kind::boundary), 9);
}

TEST(MakeTiles, CubesTouchingAlongAnEdgeStayClosed)
{
    const auto t = joined(fx::soup(fx::joined(unit_cube(), fx::moved(unit_cube(), {1, 1, 0}))), {70, 12});
    fx::expect_valid_net(t.net);
    EXPECT_EQ(t.net.faces.size(), 12u);
    EXPECT_EQ(fx::count_pieces(t.net), 2);
    EXPECT_EQ(fx::count_sides(t.net, side_kind::boundary), 0);
    EXPECT_NEAR(relative_volume(t), 2, 1e-9);
}

TEST(MakeTiles, KeepsTwoPieces)
{
    const auto t = joined(fx::soup(fx::joined(unit_cube(), fx::moved(tetrahedron(), {5, 0, 0}))), {70, 12});
    fx::expect_valid_net(t.net);
    EXPECT_EQ(t.net.faces.size(), 10u);
    EXPECT_EQ(fx::count_pieces(t.net), 2);
    EXPECT_NEAR(fx::longest_side(t.net), 70, 1e-9);
}

// The plate's top and bottom each go round the hole, so each is cut in two.
TEST(MakeTiles, CutsTilesThatGoRoundAHole)
{
    const auto t = joined(fx::soup(fx::square_ring()), {70, 12});
    fx::expect_valid_net(t.net);
    EXPECT_EQ(t.net.faces.size(), 12u);
    EXPECT_EQ(fx::count_sides(t.net, side_kind::boundary), 0);
    EXPECT_NEAR(relative_volume(t), 8.0 / 27, 1e-9);
    EXPECT_TRUE(noted(t, "hole"));
}

TEST(MakeTiles, DenseSphereIsSimplified)
{
    const auto t = joined(fx::soup(fx::uv_sphere(25, 21)), {70, 12});
    fx::expect_valid_net(t.net);
    EXPECT_LE(t.net.faces.size(), 12u);
    EXPECT_GE(t.net.faces.size(), 8u);
    EXPECT_EQ(fx::count_sides(t.net, side_kind::boundary), 0);
    EXPECT_NEAR(fx::longest_side(t.net), 70, 1e-9);
    // still round: 36 pi V^2 / A^3 is 1 for a sphere, 0.52 for a cube
    const double v = fx::folded_volume(t.net);
    EXPECT_GT(36 * M_PI * v * v / std::pow(fx::folded_area(t.net), 3), 0.4);
    EXPECT_TRUE(noted(t, "simplified"));
}

TEST(MakeTiles, SimplifyingKeepsARimOpen)
{
    mesh dome = fx::uv_sphere(24, 20);
    std::erase_if(dome.faces, [&](const auto& f) {
        return std::any_of(f.begin(), f.end(), [&](int v) { return dome.vertices[v].z() < -1e-9; });
    });
    const auto t = joined(dome, {70, 12});
    fx::expect_valid_net(t.net);
    EXPECT_LE(t.net.faces.size(), 12u);
    EXPECT_GT(fx::count_sides(t.net, side_kind::boundary), 2);
    // the rim stays in its plane
    std::vector<chitos::vec3> rim;
    for (const auto& f : t.net.faces)
        for (int k = 0; k < f.corners(); ++k)
            if (f.sides[k].kind == side_kind::boundary) rim.push_back(f.folded[k]);
    const chitos::vec3 n = (rim[1] - rim[0]).cross(rim[2] - rim[0]).normalized();
    for (const auto& p : rim) EXPECT_NEAR(n.dot(p - rim[0]), 0, 1);
}

TEST(MakeTiles, SmallPiecesGiveWayWhenTilesRunOut)
{
    mesh crumb = tetrahedron();
    for (auto& v : crumb.vertices) v *= 0.01;
    const auto t = joined(fx::joined(fx::uv_sphere(12, 8), fx::moved(crumb, {3, 0, 0})), {70, 12});
    fx::expect_valid_net(t.net);
    EXPECT_LE(t.net.faces.size(), 12u);
    EXPECT_EQ(fx::count_pieces(t.net), 1);
    EXPECT_TRUE(noted(t, "largest"));
}

// A big cube and three small ones: two cubes make 12 tiles without touching any shape.
TEST(MakeTiles, DropsPiecesRatherThanBendingThem)
{
    mesh m = fx::box({0, 0, 0}, {4, 4, 4});
    for (int k = 0; k < 3; ++k) m = fx::joined(m, fx::moved(unit_cube(), {6 + 2.0 * k, 0, 0}));
    const auto t = joined(m, {70, 12});
    fx::expect_valid_net(t.net);
    EXPECT_EQ(t.net.faces.size(), 12u);
    EXPECT_EQ(fx::count_pieces(t.net), 2);
    EXPECT_NEAR(relative_volume(t), 65.0 / 64, 1e-9);
    EXPECT_FALSE(noted(t, "simplified"));
}

// A plate with a hole through it cannot be closed with 8 tiles, so it is left as it was.
TEST(MakeTiles, SaysWhenItCannotGetDownToTheLimit)
{
    const auto t = joined(fx::soup(fx::square_ring()), {70, 8});
    fx::expect_valid_net(t.net);
    EXPECT_LE(t.net.faces.size(), 12u);
    EXPECT_GT(t.net.faces.size(), 8u);
    EXPECT_EQ(fx::count_sides(t.net, side_kind::boundary), 0);
    EXPECT_TRUE(noted(t, "could not"));
}

// Every use of a vertex moves alike if `together`, else each face's corners move on their own.
mesh shaken(const mesh& m, double by, bool together)
{
    mesh out = m;
    std::map<std::array<double, 3>, vec3> shift;
    std::mt19937 random{1};
    const auto next = [&] { return by * (random() / 4294967296.0 - 0.5); };
    for (vec3& v : out.vertices) {
        const vec3 d{next(), next(), next()};
        v += together ? shift.try_emplace({v.x(), v.y(), v.z()}, d).first->second : d;
    }
    return out;
}

// The first is below the weld distance, the last above the flatness one.
TEST(MakeTiles, NoisyFlatFacesGiveValidTiles)
{
    for (const mesh& clean : {fx::refined(fx::soup(fx::square_ring()), 2), fx::refined(fx::soup(fx::l_prism()), 2)})
        for (const double noise : {1e-6, 3e-5, 1e-4, 3e-4, 1e-3, 3e-3}) {
            SCOPED_TRACE(noise);
            const auto t = joined(shaken(clean, noise, true), {70, 40});
            fx::expect_valid_net(t.net, {0.02});
            EXPECT_EQ(fx::count_sides(t.net, side_kind::boundary), 0);
            EXPECT_LE(t.net.faces.size(), 40u);
            const auto torn = joined(shaken(clean, noise, false), {70, 40});
            fx::expect_valid_net(torn.net, {0.02});
        }
}

// Its faces are nearer one another than the noise is high, so straightened outlines cross.
TEST(MakeTiles, NoisyThinPlateStaysClosed)
{
    const auto tiles = chitos::make_tiles(shaken(fx::refined(fx::soup(fx::box({0, 0, 0}, {1, 0.1, 0.001})), 2), 3e-4, true), {70, 1000}).tiles;
    std::vector<std::pair<vec3, vec3>> sides;
    for (const auto& t : tiles)
        for (std::size_t k = 0; k < t.folded.size(); ++k) sides.emplace_back(t.folded[k], t.folded[(k + 1) % t.folded.size()]);
    EXPECT_FALSE(sides.empty());
    for (const auto& [from, to] : sides)
        EXPECT_TRUE(std::any_of(sides.begin(), sides.end(), [&](const auto& s) { return (s.first - to).norm() < 1e-3 && (s.second - from).norm() < 1e-3; }));
}

TEST(MakeTiles, TinyNoiseKeepsTheTiles)
{
    const auto t = joined(shaken(fx::refined(fx::soup(fx::square_ring()), 2), 1e-6, false), {70, 12});
    EXPECT_EQ(t.net.faces.size(), 12u);
    EXPECT_NEAR(relative_volume(t), 8.0 / 27, 1e-5);
}

TEST(MakeTiles, ScalesToTheLongestTileSide)
{
    for (const double edge : {10.0, 250.0})
        EXPECT_NEAR(fx::longest_side(joined(fx::soup(fx::l_prism()), {edge, 12}).net), edge, 1e-9);
}

TEST(MakeTiles, SameMeshSameTiles)
{
    const mesh m = fx::uv_sphere(16, 12);
    const auto a = joined(m, {70, 12});
    const auto b = joined(m, {70, 12});
    ASSERT_EQ(a.net.faces.size(), b.net.faces.size());
    for (std::size_t i = 0; i < a.net.faces.size(); ++i) EXPECT_EQ(a.net.faces[i].flat, b.net.faces[i].flat);
    EXPECT_EQ(a.notes, b.notes);
}

TEST(MakeTiles, RejectsMeshesWithNoSurface)
{
    EXPECT_THROW(joined(mesh{}, {70, 12}), std::runtime_error);
    mesh m = unit_cube();
    m.faces = {{0, 1, 1}, {0, 0, 0}};
    EXPECT_THROW(joined(m, {70, 12}), std::runtime_error);
    m.faces = {{0, 1, 99}};
    EXPECT_THROW(joined(m, {70, 12}), std::runtime_error);
    m = unit_cube();
    m.vertices[3].x() = std::numeric_limits<double>::quiet_NaN();
    EXPECT_THROW(joined(m, {70, 12}), std::runtime_error);
    EXPECT_THROW(joined(unit_cube(), {0, 12}), std::runtime_error);
    EXPECT_THROW(joined(unit_cube(), {70, 0}), std::runtime_error);
}

}  // namespace
