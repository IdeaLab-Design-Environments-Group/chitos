#include "fixtures/mesh_fixtures.hpp"

#include <gtest/gtest.h>

#include <algorithm>
#include <cmath>
#include <map>
#include <set>
#include <utility>

#include <Eigen/Geometry>

#include "geometry/plane.hpp"
#include "parts/pogo.hpp"

namespace chitos {

net make_tet_net(double edge)
{
    const vec2 big[]{{0, 0}, {2 * edge, 0}, {edge, std::sqrt(3.0) * edge}};
    const vec2 mid[]{(big[0] + big[1]) / 2, (big[1] + big[2]) / 2, (big[2] + big[0]) / 2};
    const vec2 middle = (big[0] + big[1] + big[2]) / 3;
    const vec3 tip{middle.x(), middle.y(), -std::sqrt(2.0 / 3.0) * edge};
    std::vector<pattern_tile> tiles{{{mid[0], mid[1], mid[2]}, {lift(mid[0]), lift(mid[1]), lift(mid[2])}}};
    for (int i = 0; i < 3; ++i) {
        const vec2& before = mid[(i + 2) % 3];
        tiles.push_back({{big[i], mid[i], before}, {tip, lift(mid[i]), lift(before)}});
    }
    return net_from_pattern(tiles);
}

}  // namespace chitos

namespace chitos::fixtures {

namespace {

constexpr double touch_tolerance = 1e-3;  // mm

bool inside(const std::vector<vec2>& ring, const vec2& p)
{
    bool in = false;
    for (std::size_t i = 0; i < ring.size(); ++i) {
        const vec2& a = ring[i];
        const vec2& b = ring[(i + 1) % ring.size()];
        if ((a.y() > p.y()) != (b.y() > p.y()) && p.x() < a.x() + (b.x() - a.x()) * (p.y() - a.y()) / (b.y() - a.y())) in = !in;
    }
    return in;
}

// Whether the segments cross, each end more than touch_tolerance past the other's line.
bool crosses(const vec2& a, const vec2& b, const vec2& c, const vec2& d)
{
    const auto parted = [](const vec2& p, const vec2& q, const vec2& r, const vec2& s) {
        const vec2 u = (q - p).normalized();
        const double x = cross2(u, r - p);
        const double y = cross2(u, s - p);
        return x * y < 0 && std::min(std::abs(x), std::abs(y)) > touch_tolerance;
    };
    return parted(a, b, c, d) && parted(c, d, a, b);
}

// No side meets another but at the corner two neighbours share.
bool is_simple(const std::vector<vec2>& ring)
{
    const std::size_t n = ring.size();
    for (std::size_t i = 0; i < n; ++i)
        for (std::size_t j = 0; j < n; ++j) {
            const vec2& a = ring[j];
            const vec2& b = ring[(j + 1) % n];
            if (i != j && i != (j + 1) % n && segment_distance(ring[i], a, b) < 1e-6) return false;
            if (crosses(ring[i], ring[(i + 1) % n], a, b)) return false;
        }
    return true;
}

// Pose of a face at fold fraction 1: its parent's pose, then the whole turn about its own hinge line.
Eigen::Isometry3d composed_pose(const net& n, int f)
{
    const face& t = n.faces[f];
    Eigen::Isometry3d pose = Eigen::Isometry3d::Identity();
    if (t.parent < 0) {
        pose.linear() = t.rotation;
        pose.translation() = t.offset;
        return pose;
    }
    const vec2 a2 = t.side_point(*t.hinge_side, 0);
    const vec2 b2 = t.side_point(*t.hinge_side, 1);
    const vec3 a{a2.x(), a2.y(), 0};
    const vec3 axis = vec3{b2.x() - a2.x(), b2.y() - a2.y(), 0}.normalized();
    pose.linear() = Eigen::AngleAxisd{t.fold_angle, axis}.toRotationMatrix();
    pose.translation() = a - pose.linear() * a;
    return composed_pose(n, t.parent) * pose;
}

}  // namespace

mesh box(const vec3& lo, const vec3& hi)
{
    mesh m;
    for (const double z : {lo.z(), hi.z()})
        for (const auto& [x, y] : {std::pair{lo.x(), lo.y()}, {hi.x(), lo.y()}, {hi.x(), hi.y()}, {lo.x(), hi.y()}})
            m.vertices.emplace_back(x, y, z);
    m.faces = {{0, 3, 2, 1}, {4, 5, 6, 7}, {0, 1, 5, 4}, {2, 3, 7, 6}, {3, 0, 4, 7}, {1, 2, 6, 5}};
    return m;
}

mesh open_box()
{
    mesh m = box({0, 0, 0}, {1, 1, 1});
    m.faces.erase(m.faces.begin() + 1);
    return m;
}

mesh l_prism()
{
    // starts at the reflex corner, so fanning a face from its first corner stays inside it
    const std::vector<vec2> outline{{1, 1}, {1, 2}, {0, 2}, {0, 0}, {2, 0}, {2, 1}};
    const int n = static_cast<int>(outline.size());
    mesh m;
    for (const double z : {0.0, 1.0})
        for (const vec2& p : outline) m.vertices.emplace_back(p.x(), p.y(), z);
    m.faces = {{0, 5, 4, 3, 2, 1}, {6, 7, 8, 9, 10, 11}};
    for (int k = 0; k < n; ++k) m.faces.push_back({k, (k + 1) % n, n + (k + 1) % n, n + k});
    return m;
}

mesh saddle()
{
    mesh m;
    m.vertices.emplace_back(0, 0, 0);
    for (int k = 0; k < 8; ++k)
        m.vertices.emplace_back(std::cos(k * M_PI / 4), std::sin(k * M_PI / 4), k % 2 == 0 ? 0.6 : -0.6);
    for (int k = 0; k < 8; ++k) m.faces.push_back({0, 1 + k, 1 + (k + 1) % 8});
    return m;
}

mesh square_ring()
{
    mesh m;
    for (const double z : {0.0, 1.0})
        for (int y = 0; y < 4; ++y)
            for (int x = 0; x < 4; ++x) m.vertices.emplace_back(x, y, z);
    const auto at = [](int x, int y, int z) { return 16 * z + 4 * y + x; };
    for (int y = 0; y < 3; ++y)
        for (int x = 0; x < 3; ++x) {
            if (x == 1 && y == 1) continue;
            m.faces.push_back({at(x, y, 1), at(x + 1, y, 1), at(x + 1, y + 1, 1), at(x, y + 1, 1)});
            m.faces.push_back({at(x, y, 0), at(x, y + 1, 0), at(x + 1, y + 1, 0), at(x + 1, y, 0)});
        }
    for (int k = 0; k < 3; ++k) {
        m.faces.push_back({at(k, 0, 0), at(k + 1, 0, 0), at(k + 1, 0, 1), at(k, 0, 1)});
        m.faces.push_back({at(k + 1, 3, 0), at(k, 3, 0), at(k, 3, 1), at(k + 1, 3, 1)});
        m.faces.push_back({at(0, k + 1, 0), at(0, k, 0), at(0, k, 1), at(0, k + 1, 1)});
        m.faces.push_back({at(3, k, 0), at(3, k + 1, 0), at(3, k + 1, 1), at(3, k, 1)});
    }
    m.faces.push_back({at(2, 1, 0), at(1, 1, 0), at(1, 1, 1), at(2, 1, 1)});
    m.faces.push_back({at(1, 2, 0), at(2, 2, 0), at(2, 2, 1), at(1, 2, 1)});
    m.faces.push_back({at(1, 1, 0), at(1, 2, 0), at(1, 2, 1), at(1, 1, 1)});
    m.faces.push_back({at(2, 2, 0), at(2, 1, 0), at(2, 1, 1), at(2, 2, 1)});
    return m;
}

mesh half_ramp()
{
    mesh m;
    m.vertices = {{0, 0, 0}, {2, 0, 0}, {2, 1, 0}, {0, 1, 0}, {0, 0, 1}, {1, 0, 1},
                  {2, 0, 1}, {2, 1, 0.5}, {1, 1, 0.5}, {1, 1, 1}, {0, 1, 1}};
    m.faces = {{0, 3, 2, 1}, {5, 4, 0, 1, 6}, {8, 7, 2, 3, 10, 9}, {3, 0, 4, 10},
               {1, 2, 7, 6}, {4, 5, 9, 10}, {5, 6, 7, 8}, {5, 8, 9}};
    return m;
}

mesh uv_sphere(int around, int rings)
{
    mesh m;
    m.vertices.emplace_back(0, 0, 1);
    for (int r = 1; r < rings; ++r)
        for (int k = 0; k < around; ++k) {
            const double lat = M_PI * r / rings;
            const double lon = 2 * M_PI * k / around;
            m.vertices.emplace_back(std::sin(lat) * std::cos(lon), std::sin(lat) * std::sin(lon), std::cos(lat));
        }
    m.vertices.emplace_back(0, 0, -1);
    const int south = static_cast<int>(m.vertices.size()) - 1;
    const auto at = [&](int r, int k) { return 1 + (r - 1) * around + k % around; };
    for (int k = 0; k < around; ++k) {
        m.faces.push_back({0, at(1, k), at(1, k + 1)});
        m.faces.push_back({south, at(rings - 1, k + 1), at(rings - 1, k)});
        for (int r = 1; r + 1 < rings; ++r) {
            m.faces.push_back({at(r, k), at(r + 1, k), at(r + 1, k + 1)});
            m.faces.push_back({at(r, k), at(r + 1, k + 1), at(r, k + 1)});
        }
    }
    return m;
}

mesh joined(const mesh& a, const mesh& b)
{
    mesh m = a;
    const int shift = static_cast<int>(a.vertices.size());
    m.vertices.insert(m.vertices.end(), b.vertices.begin(), b.vertices.end());
    for (std::vector<int> f : b.faces) {
        for (int& v : f) v += shift;
        m.faces.push_back(std::move(f));
    }
    return m;
}

mesh moved(mesh m, const vec3& by)
{
    for (vec3& v : m.vertices) v += by;
    return m;
}

mesh inside_out(mesh m)
{
    for (std::vector<int>& f : m.faces) std::reverse(f.begin(), f.end());
    return m;
}

mesh soup(const mesh& m)
{
    mesh out;
    for (const std::vector<int>& f : m.faces)
        for (std::size_t k = 1; k + 1 < f.size(); ++k) {
            const int first = static_cast<int>(out.vertices.size());
            for (const int v : {f[0], f[k], f[k + 1]}) out.vertices.push_back(m.vertices[v]);
            out.faces.push_back({first, first + 1, first + 2});
        }
    return out;
}

mesh refined(mesh m, int times)
{
    for (; times > 0; --times) {
        std::map<std::pair<int, int>, int> middles;
        const auto middle = [&](int a, int b) {
            const auto [it, added] = middles.emplace(std::minmax(a, b), static_cast<int>(m.vertices.size()));
            if (added) m.vertices.push_back((m.vertices[a] + m.vertices[b]) / 2);
            return it->second;
        };
        std::vector<std::vector<int>> faces;
        for (const std::vector<int>& f : m.faces) {
            const int ab = middle(f[0], f[1]);
            const int bc = middle(f[1], f[2]);
            const int ca = middle(f[2], f[0]);
            for (const auto& t : {std::vector<int>{f[0], ab, ca}, {ab, f[1], bc}, {ca, bc, f[2]}, {ab, bc, ca}})
                faces.push_back(t);
        }
        m.faces = std::move(faces);
    }
    return m;
}

bool polygons_overlap(const std::vector<vec2>& a, const std::vector<vec2>& b)
{
    for (std::size_t i = 0; i < a.size(); ++i)
        for (std::size_t j = 0; j < b.size(); ++j)
            if (crosses(a[i], a[(i + 1) % a.size()], b[j], b[(j + 1) % b.size()])) return true;
    // no crossing: they share area only if a point just inside one lies in the other
    const auto reaches_into = [](const std::vector<vec2>& x, const std::vector<vec2>& y) {
        for (std::size_t i = 0; i < x.size(); ++i) {
            const vec2 d = (x[(i + 1) % x.size()] - x[i]).normalized();
            const vec2 p = (x[i] + x[(i + 1) % x.size()]) / 2 + 2 * touch_tolerance * vec2{-d.y(), d.x()};
            if (inside(x, p) && inside(y, p)) return true;
        }
        return false;
    };
    return reaches_into(a, b) || reaches_into(b, a);
}

void expect_valid_net(const net& n, const tile_checks& c)
{
    ASSERT_FALSE(n.faces.empty());
    const int count = static_cast<int>(n.faces.size());
    int hinge_sides = 0;
    int seam_sides = 0;
    for (int i = 0; i < count; ++i) {
        const face& f = n.faces[i];
        SCOPED_TRACE("face " + std::to_string(i));
        ASSERT_EQ(f.id, i);
        ASSERT_GE(f.corners(), 3);
        ASSERT_EQ(f.folded.size(), f.flat.size());
        ASSERT_EQ(f.sides.size(), f.flat.size());
        EXPECT_GT(ring_area(f.flat), 0);
        EXPECT_TRUE(is_simple(f.flat));
        for (int k = 0; k < f.corners(); ++k) {
            EXPECT_NEAR((f.to_folded(f.flat[k]) - f.folded[k]).norm(), 0, 1e-9);
            const face_side& s = f.sides[k];
            if (s.kind == side_kind::boundary) {
                EXPECT_EQ(s.partner_face, -1);
                EXPECT_EQ(s.partner_side, -1);
                continue;
            }
            (s.kind == side_kind::hinge ? hinge_sides : seam_sides) += 1;
            const face& g = n.faces.at(s.partner_face);
            const face_side& back = g.sides.at(s.partner_side);
            EXPECT_EQ(back.partner_face, i);
            EXPECT_EQ(back.partner_side, k);
            EXPECT_EQ(back.kind, s.kind);
            EXPECT_NEAR(f.side_length(k), g.side_length(s.partner_side), std::max(1e-7, c.seam_gap));
            for (const double t : {0.0, 1.0})
                EXPECT_LE((f.to_folded(f.side_point(k, t)) - g.to_folded(g.side_point(s.partner_side, 1 - t))).norm(), c.seam_gap);
        }
        EXPECT_NEAR((f.rotation.transpose() * f.rotation - Eigen::Matrix3d::Identity()).norm(), 0, 1e-9);
        const Eigen::Isometry3d pose = composed_pose(n, i);
        EXPECT_NEAR((pose.linear() - f.rotation).norm(), 0, 1e-9);
        EXPECT_NEAR((pose.translation() - f.offset).norm(), 0, 1e-7);
        EXPECT_EQ(f.parent < 0, !f.hinge_side.has_value());
        if (f.parent >= 0) {
            EXPECT_EQ(f.sides[*f.hinge_side].partner_face, f.parent);
            EXPECT_EQ(f.sides[*f.hinge_side].kind, side_kind::hinge);
            EXPECT_EQ(n.faces[f.parent].sheet, f.sheet);
        }
    }
    EXPECT_TRUE(n.faces[0].rotation.isIdentity(1e-12));
    EXPECT_NEAR(n.faces[0].offset.norm(), 0, 1e-12);

    EXPECT_EQ(count_joints(n, true) * 2, hinge_sides);
    EXPECT_EQ(count_joints(n, false) * 2, seam_sides);

    // one root per sheet, sheets counted from 0, every other face folding before its parent
    std::map<int, int> roots;
    std::vector<int> when(n.faces.size(), count);
    for (std::size_t i = 0; i < n.fold_order.size(); ++i) when[n.fold_order[i]] = static_cast<int>(i);
    for (const face& f : n.faces) {
        if (f.parent < 0) ++roots[f.sheet];
        else EXPECT_LT(when[f.id], when[f.parent]) << "face " << f.id;
    }
    EXPECT_EQ(n.fold_order.size() + roots.size(), n.faces.size());
    int sheet = 0;
    for (const auto& [id, number] : roots) {
        EXPECT_EQ(id, sheet++);
        EXPECT_EQ(number, 1);
    }

    for (int i = 0; i < count; ++i)
        for (int j = i + 1; j < count; ++j)
            EXPECT_FALSE(polygons_overlap(n.faces[i].flat, n.faces[j].flat)) << i << " and " << j;
}

int count_sides(const net& n, side_kind kind)
{
    int count = 0;
    for (const face& f : n.faces)
        for (const face_side& s : f.sides) count += s.kind == kind ? 1 : 0;
    return count;
}

int count_joints(const net& n, bool hinges)
{
    const std::vector<joint> joints = net_joints(n);
    return static_cast<int>(std::count_if(joints.begin(), joints.end(), [&](const joint& j) { return j.hinge == hinges; }));
}

int count_sheets(const net& n)
{
    std::set<int> sheets;
    for (const face& f : n.faces) sheets.insert(f.sheet);
    return static_cast<int>(sheets.size());
}

int count_pieces(const net& n)
{
    std::vector<bool> seen(n.faces.size(), false);
    int pieces = 0;
    for (const face& start : n.faces) {
        if (seen[start.id]) continue;
        ++pieces;
        seen[start.id] = true;
        std::vector<int> queue{start.id};
        for (std::size_t head = 0; head < queue.size(); ++head)
            for (const face_side& s : n.faces[queue[head]].sides)
                if (s.partner_face >= 0 && !seen[s.partner_face]) {
                    seen[s.partner_face] = true;
                    queue.push_back(s.partner_face);
                }
    }
    return pieces;
}

double longest_side(const net& n)
{
    double longest = 0;
    for (const face& f : n.faces)
        for (int k = 0; k < f.corners(); ++k) longest = std::max(longest, f.side_length(k));
    return longest;
}

double folded_volume(const net& n)
{
    double v = 0;
    for (const face& f : n.faces)
        for (int k = 1; k + 1 < f.corners(); ++k) v += f.folded[0].dot(f.folded[k].cross(f.folded[k + 1])) / 6;
    return v;
}

double folded_area(const net& n)
{
    double sum = 0;
    for (const face& f : n.faces) sum += ring_area(f.flat);
    return sum;
}

net loose_net(std::vector<pattern_tile> tiles)
{
    double right = 0;
    for (pattern_tile& t : tiles) {
        const auto [low, high] = std::minmax_element(t.flat.begin(), t.flat.end(), [](const vec2& a, const vec2& b) { return a.x() < b.x(); });
        const double left = low->x();
        const double width = high->x() - left;
        for (vec2& p : t.flat) p.x() += right - left;
        right += width + 10;
    }
    return net_from_pattern(tiles);
}

net loose_net(const mesh& m)
{
    std::vector<pattern_tile> tiles;
    for (const std::vector<int>& f : m.faces) {
        std::vector<vec3> corners;
        for (const int v : f) corners.push_back(m.vertices[v]);
        tiles.push_back(in_plane(std::move(corners)));
    }
    return loose_net(std::move(tiles));
}

net cube_net(double edge)
{
    const auto square = [](double x, double y, const std::vector<vec3>& folded) {
        return pattern_tile{{{x, y}, {x + 1, y}, {x + 1, y + 1}, {x, y + 1}}, folded};
    };
    std::vector<pattern_tile> cross{square(0, 0, {{0, 0, 0}, {1, 0, 0}, {1, 1, 0}, {0, 1, 0}}),
                                    square(1, 0, {{1, 0, 0}, {1, 0, -1}, {1, 1, -1}, {1, 1, 0}}),
                                    square(-1, 0, {{0, 0, -1}, {0, 0, 0}, {0, 1, 0}, {0, 1, -1}}),
                                    square(0, 1, {{0, 1, 0}, {1, 1, 0}, {1, 1, -1}, {0, 1, -1}}),
                                    square(0, -1, {{0, 0, -1}, {1, 0, -1}, {1, 0, 0}, {0, 0, 0}}),
                                    square(2, 0, {{1, 0, -1}, {0, 0, -1}, {0, 1, -1}, {1, 1, -1}})};
    for (pattern_tile& t : cross) {
        for (vec2& p : t.flat) p *= edge;
        for (vec3& p : t.folded) p *= edge;
    }
    return net_from_pattern(cross);
}

}  // namespace chitos::fixtures
