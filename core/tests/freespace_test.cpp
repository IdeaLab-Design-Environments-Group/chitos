#include <gtest/gtest.h>

#include <algorithm>
#include <cmath>

#include "chitos/freespace.hpp"

namespace {

using chitos::polygon;
using chitos::region;
using chitos::vec2;

constexpr double tol = 1e-6;

polygon square(double x0, double y0, double x1, double y1) { return {{x0, y0}, {x1, y0}, {x1, y1}, {x0, y1}}; }

// 10x10 tile minus a centred 2x2 obstacle at margin 0.5
region centred_obstacle()
{
    return chitos::free_region(square(0, 0, 10, 10), {{square(4, 4, 6, 6), {}}}, 0.5);
}

double cross(const vec2& a, const vec2& b) { return a.x() * b.y() - a.y() * b.x(); }

double triangle_area(const chitos::triangulation& t, int i)
{
    const auto& v = t.triangles[i];
    return cross(t.vertices[v[1]] - t.vertices[v[0]], t.vertices[v[2]] - t.vertices[v[0]]) / 2;
}

bool triangle_contains(const chitos::triangulation& t, int i, const vec2& p)
{
    const auto& v = t.triangles[i];
    for (int k = 0; k < 3; ++k) {
        const vec2& a = t.vertices[v[k]];
        const vec2& b = t.vertices[v[(k + 1) % 3]];
        if (cross(b - a, p - a) < -1e-9) return false;
    }
    return true;
}

TEST(FreeSpace, CentredObstacleArea)
{
    const auto r = centred_obstacle();
    EXPECT_EQ(r.outer.size(), 1u);
    EXPECT_EQ(r.holes.size(), 1u);
    EXPECT_NEAR(chitos::area(r), 9 * 9 - 3 * 3, tol);
}

TEST(FreeSpace, ContainsGapButNotObstacle)
{
    const auto r = centred_obstacle();
    EXPECT_FALSE(chitos::contains(r, {5, 5}));
    EXPECT_TRUE(chitos::contains(r, {2.5, 5}));
    EXPECT_FALSE(chitos::contains(r, {0.2, 5}));
    EXPECT_TRUE(chitos::contains(r, {0.5, 5}));  // boundary counts
    EXPECT_TRUE(chitos::contains(r, {3.5, 5}));
}

TEST(FreeSpace, SegmentInside)
{
    const auto r = centred_obstacle();
    EXPECT_FALSE(chitos::segment_inside(r, {2, 5}, {8, 5}));
    EXPECT_TRUE(chitos::segment_inside(r, {2, 1}, {2, 9}));
    EXPECT_TRUE(chitos::segment_inside(r, {3.5, 2}, {3.5, 8}));  // along the hole edge
    EXPECT_FALSE(chitos::segment_inside(r, {0.2, 2}, {2, 2}));   // starts outside the tile inset
}

TEST(FreeSpace, FreeStretchesOfALine)
{
    const region r = centred_obstacle();  // free from 0.5 to 9.5, less 3.5 to 6.5
    const auto stretches = [&](const vec2& a, const vec2& b) { return chitos::free_stretches(r, a, b); };
    const auto across = stretches({0, 5}, {8, 5});
    ASSERT_EQ(across.size(), 2u);
    EXPECT_NEAR(across[0].first, 0.5, tol);
    EXPECT_NEAR(across[0].second, 3.5, tol);
    EXPECT_NEAR(across[1].first, 6.5, tol);
    EXPECT_NEAR(across[1].second, 8, tol);
    // touching the obstacle's edge does not split a stretch
    const auto along = stretches({3.5, 2}, {3.5, 8});
    ASSERT_EQ(along.size(), 1u);
    EXPECT_NEAR(along[0].second - along[0].first, 6, tol);
    EXPECT_TRUE(stretches({4, 5}, {6, 5}).empty());
    EXPECT_EQ(stretches({2, 2}, {2, 2}).size(), 1u);
    EXPECT_TRUE(stretches({5, 5}, {5, 5}).empty());
}

TEST(FreeSpace, ObstacleTouchingTileEdge)
{
    const auto r = chitos::free_region(square(0, 0, 10, 10), {{square(4, 0, 6, 2), {}}}, 0.5);
    // 9x9 inset minus the 3x2 notch the grown obstacle bites from it
    EXPECT_NEAR(chitos::area(r), 81 - 6, tol);
    EXPECT_EQ(r.outer.size(), 1u);
    EXPECT_TRUE(r.holes.empty());
    EXPECT_FALSE(chitos::contains(r, {5, 1}));
    EXPECT_TRUE(chitos::contains(r, {5, 3}));
    EXPECT_TRUE(chitos::contains(r, {2, 1}));
    EXPECT_TRUE(chitos::contains(r, {8, 1}));
}

TEST(FreeSpace, CornersOfCentredObstacle)
{
    const auto corners = chitos::free_corners(centred_obstacle());
    ASSERT_EQ(corners.size(), 4u);
    const vec2 centre{5, 5};
    for (const auto& c : corners) {
        const vec2 d = c.pos - centre;
        EXPECT_NEAR(std::abs(d.x()), 1.5, tol);
        EXPECT_NEAR(std::abs(d.y()), 1.5, tol);
        EXPECT_NEAR(c.bisector.norm(), 1, tol);
        const vec2 outward = d.normalized();
        EXPECT_NEAR(c.bisector.dot(outward), 1, tol);
    }
}

TEST(FreeSpace, TileCornersAreNotReflex)
{
    const auto r = chitos::free_region(square(0, 0, 10, 10), {}, 0.5);
    EXPECT_NEAR(chitos::area(r), 81, tol);
    EXPECT_TRUE(chitos::free_corners(r).empty());
}

TEST(FreeSpace, NotchCornersAreReflex)
{
    const auto r = chitos::free_region(square(0, 0, 10, 10), {{square(4, 0, 6, 2), {}}}, 0.5);
    const auto corners = chitos::free_corners(r);
    ASSERT_EQ(corners.size(), 2u);
    for (const auto& c : corners) EXPECT_NEAR(c.pos.y(), 2.5, tol);
}

TEST(FreeSpace, TriangulationCoversRegion)
{
    const auto r = centred_obstacle();
    const auto t = chitos::triangulate(r);
    ASSERT_FALSE(t.triangles.empty());
    ASSERT_EQ(t.neighbours.size(), t.triangles.size());
    double sum = 0;
    for (int i = 0; i < static_cast<int>(t.triangles.size()); ++i) {
        const double a = triangle_area(t, i);
        EXPECT_GT(a, 0);  // CCW
        sum += a;
        const auto& v = t.triangles[i];
        const vec2 centroid = (t.vertices[v[0]] + t.vertices[v[1]] + t.vertices[v[2]]) / 3;
        EXPECT_TRUE(chitos::contains(r, centroid));
        EXPECT_FALSE(centroid.x() > 3.5 && centroid.x() < 6.5 && centroid.y() > 3.5 && centroid.y() < 6.5);
    }
    EXPECT_NEAR(sum, chitos::area(r), tol);
}

TEST(FreeSpace, NeighboursShareEdges)
{
    const auto t = chitos::triangulate(centred_obstacle());
    int shared = 0;
    for (std::size_t i = 0; i < t.triangles.size(); ++i)
        for (int k = 0; k < 3; ++k) {
            const int n = t.neighbours[i][k];
            if (n < 0) continue;
            ++shared;
            const int a = t.triangles[i][k];
            const int b = t.triangles[i][(k + 1) % 3];
            const auto& o = t.triangles[n];
            EXPECT_NE(std::find(o.begin(), o.end(), a), o.end());
            EXPECT_NE(std::find(o.begin(), o.end(), b), o.end());
            EXPECT_NE(std::find(t.neighbours[n].begin(), t.neighbours[n].end(), static_cast<int>(i)),
                      t.neighbours[n].end());
        }
    EXPECT_GT(shared, 0);
}

TEST(FreeSpace, BoundaryEdgesHaveNoNeighbour)
{
    const auto r = centred_obstacle();
    const auto t = chitos::triangulate(r);
    int boundary = 0;
    for (std::size_t i = 0; i < t.triangles.size(); ++i)
        for (int k = 0; k < 3; ++k) {
            if (t.neighbours[i][k] >= 0) continue;
            ++boundary;
            const vec2 mid = (t.vertices[t.triangles[i][k]] + t.vertices[t.triangles[i][(k + 1) % 3]]) / 2;
            const bool on_outer = std::abs(mid.x() - 0.5) < tol || std::abs(mid.x() - 9.5) < tol ||
                                  std::abs(mid.y() - 0.5) < tol || std::abs(mid.y() - 9.5) < tol;
            const bool on_hole = std::abs(std::max(std::abs(mid.x() - 5), std::abs(mid.y() - 5)) - 1.5) < tol;
            EXPECT_TRUE(on_outer || on_hole);
        }
    EXPECT_GE(boundary, 8);
}

TEST(FreeSpace, LocateOnSharedEdge)
{
    const auto t = chitos::triangulate(centred_obstacle());
    bool found = false;
    for (std::size_t i = 0; i < t.triangles.size() && !found; ++i)
        for (int k = 0; k < 3 && !found; ++k) {
            if (t.neighbours[i][k] < 0) continue;
            found = true;
            const vec2 mid = (t.vertices[t.triangles[i][k]] + t.vertices[t.triangles[i][(k + 1) % 3]]) / 2;
            const int hit = chitos::locate(t, mid);
            ASSERT_GE(hit, 0);
            EXPECT_TRUE(triangle_contains(t, hit, mid));
        }
    EXPECT_TRUE(found);
}

TEST(FreeSpace, LocateOutsideIsMinusOne)
{
    const auto t = chitos::triangulate(centred_obstacle());
    EXPECT_EQ(chitos::locate(t, {5, 5}), -1);
    EXPECT_EQ(chitos::locate(t, {-3, 4}), -1);
    const int hit = chitos::locate(t, {2, 2});
    ASSERT_GE(hit, 0);
    EXPECT_TRUE(triangle_contains(t, hit, {2, 2}));
}

// The way in to a pad stays free although the part around it is grown.
TEST(FreeRegion, OpeningsStayFree)
{
    const auto r = chitos::free_region(square(0, 0, 20, 20), {{square(8, 8, 12, 12), {square(11, 0, 20, 20)}}}, 1.0);
    EXPECT_FALSE(chitos::contains(r, {10, 10}));
    EXPECT_FALSE(chitos::contains(r, {7.5, 10}));
    EXPECT_TRUE(chitos::contains(r, {11.5, 10}));
}

TEST(Rings, ContainTheirInsideAndEdge)
{
    const auto ring = square(0, 0, 4, 4);
    for (const chitos::vec2& in : {chitos::vec2(2, 2), chitos::vec2(0, 2), chitos::vec2(4, 4)}) EXPECT_TRUE(chitos::contains(ring, in));
    for (const chitos::vec2& out : {chitos::vec2(4.001, 2), chitos::vec2(-1, 4)}) EXPECT_FALSE(chitos::contains(ring, out));
}

// An L with its inner corner at (4, 4).
TEST(Rings, InsetMovesEachSideByItsOwnGap)
{
    const polygon ell{{0, 0}, {10, 0}, {10, 4}, {4, 4}, {4, 10}, {0, 10}};
    const polygon want{{0.6, 0.1}, {9.8, 0.1}, {9.8, 3.7}, {3.6, 3.7}, {3.6, 9.5}, {0.6, 9.5}};
    const polygon got = chitos::inset(ell, {0.1, 0.2, 0.3, 0.4, 0.5, 0.6});
    ASSERT_EQ(got.size(), want.size());
    for (std::size_t i = 0; i < want.size(); ++i) EXPECT_NEAR((got[i] - want[i]).norm(), 0, tol) << "corner " << i;
}

TEST(Rings, InsetOfASliverStaysARing)
{
    const polygon thin = chitos::inset(square(0, 0, 30, 1), {0.8, 0.8, 0.8, 0.8});
    EXPECT_GT(thin[3].y(), thin[0].y());
}

TEST(Rings, WellInsideKeepsOffTheSides)
{
    const auto ring = square(0, 0, 4, 4);
    EXPECT_TRUE(chitos::well_inside(ring, {1, 2}, 0.9));
    EXPECT_FALSE(chitos::well_inside(ring, {1, 2}, 1.1));
    EXPECT_FALSE(chitos::well_inside(ring, {-2, 2}, 1));
}

TEST(Rings, GrowShrinkAndOverlap)
{
    EXPECT_NEAR(chitos::area({{chitos::grown(square(0, 0, 4, 4), 1)}, {}}), 36, 1e-6);
    EXPECT_NEAR(chitos::area({{chitos::grown(square(0, 0, 4, 4), -1)}, {}}), 4, 1e-6);
    EXPECT_TRUE(chitos::grown(square(0, 0, 4, 4), -3).empty());
    EXPECT_NEAR(chitos::shared_area(square(0, 0, 4, 4), square(3, 3, 8, 8)), 1, 1e-6);
    EXPECT_NEAR(chitos::shared_area(square(0, 0, 4, 4), square(4, 0, 8, 8)), 0, 1e-6);
}

}  // namespace
