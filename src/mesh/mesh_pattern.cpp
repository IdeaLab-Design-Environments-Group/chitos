#include <algorithm>
#include <cmath>
#include <numeric>
#include <stdexcept>
#include <string>
#include <utility>

#include <Eigen/Geometry>
#include <clipper2/clipper.h>

#include "mesh/mesh.hpp"
#include "mesh/mesh_steps.hpp"

namespace chitos {

namespace {

constexpr double same_place = 1e-3;  // mm, well above the rounding of corners on their way here
constexpr double thinnest = 1e-6;    // mm, a tile narrower than this somewhere touches itself
constexpr double at_rest = 1e-9;     // mm
constexpr int clip_precision = 8;

struct side_ref {
    int tile{-1};
    int side{-1};
};

[[noreturn]] void reject(std::size_t tile, const std::string& why)
{
    throw std::runtime_error{"pattern: tile " + std::to_string(tile) + " " + why};
}

double furthest(const pattern_tile& t, const Eigen::Isometry3d& pose)
{
    double worst = 0;
    for (std::size_t k = 0; k < t.flat.size(); ++k) worst = std::max(worst, (pose * lift(t.flat[k]) - t.folded[k]).norm());
    return worst;
}

// The pose that carries the flat corners closest to the folded ones.
Eigen::Isometry3d best_fit(const pattern_tile& t)
{
    const auto count = static_cast<Eigen::Index>(t.flat.size());
    Eigen::Matrix3Xd from(3, count);
    Eigen::Matrix3Xd to(3, count);
    for (Eigen::Index k = 0; k < count; ++k) {
        from.col(k) = lift(t.flat[k]);
        to.col(k) = t.folded[k];
    }
    return Eigen::Isometry3d{Eigen::umeyama(from, to, false)};
}

bool is_flat(const std::vector<vec3>& ring)
{
    std::vector<int> order(ring.size());
    std::iota(order.begin(), order.end(), 0);
    const vec3 normal = area_normal(ring, order).normalized();
    return std::all_of(ring.begin(), ring.end(), [&](const vec3& p) { return std::abs(normal.dot(p - ring[0])) <= same_place; });
}

double ring_area(const std::vector<vec2>& ring)
{
    double sum = 0;
    for (std::size_t i = 0; i < ring.size(); ++i) sum += cross2(ring[i], ring[(i + 1) % ring.size()]) / 2;
    return sum;
}

// Whether a corner comes within tol of another side, or two sides cross.
bool touches_itself(const std::vector<vec2>& ring, double tol)
{
    const std::size_t n = ring.size();
    for (std::size_t i = 0; i < n; ++i)
        for (std::size_t j = 0; j < n; ++j) {
            const vec2& a = ring[j];
            const vec2& b = ring[(j + 1) % n];
            if (i != j && i != (j + 1) % n && segment_distance(ring[i], a, b) <= tol) return true;
            const vec2& c = ring[i];
            const vec2& d = ring[(i + 1) % n];
            if (cross2(b - a, c - a) * cross2(b - a, d - a) < 0 && cross2(d - c, a - c) * cross2(d - c, b - c) < 0) return true;
        }
    return false;
}

// Whether two rings reach into one another by more than same_place.
bool rings_overlap(const std::vector<vec2>& a, const std::vector<vec2>& b)
{
    const auto path = [](const std::vector<vec2>& ring) {
        Clipper2Lib::PathD out;
        for (const vec2& p : ring) out.emplace_back(p.x(), p.y());
        return out;
    };
    const Clipper2Lib::PathsD shared = Clipper2Lib::Intersect({path(a)}, {path(b)}, Clipper2Lib::FillRule::NonZero, clip_precision);
    return std::any_of(shared.begin(), shared.end(), [](const Clipper2Lib::PathD& p) {
        return 2 * std::abs(Clipper2Lib::Area(p)) > same_place * Clipper2Lib::Length(p, true);
    });
}

void check(const pattern_tile& t, std::size_t id)
{
    if (t.flat.size() != t.folded.size())
        reject(id, "has " + std::to_string(t.flat.size()) + " corners flat but " + std::to_string(t.folded.size()) + " folded");
    if (t.flat.size() < 3) reject(id, "needs at least three corners");
    if (touches_itself(t.flat, thinnest)) reject(id, "touches itself");
    if (ring_area(t.flat) < 0) reject(id, "is mirrored, its flat corners run clockwise");
    if (furthest(t, best_fit(t)) <= same_place) return;
    reject(id, is_flat(t.folded) ? "has another shape folded than flat" : "is not flat when folded");
}

void check_apart(const std::vector<pattern_tile>& pattern)
{
    for (std::size_t i = 0; i < pattern.size(); ++i)
        for (std::size_t j = i + 1; j < pattern.size(); ++j)
            if (rings_overlap(pattern[i].flat, pattern[j].flat))
                throw std::runtime_error{"pattern: tiles " + std::to_string(i) + " and " + std::to_string(j) + " overlap when flat"};
}

struct tile_side {
    side_ref at;
    vec2 flat_from, flat_to;
    vec3 folded_from, folded_to;
    int partner{-1};
    bool hinge{};
};

std::vector<tile_side> sides_of(const std::vector<pattern_tile>& pattern)
{
    std::vector<tile_side> out;
    for (std::size_t i = 0; i < pattern.size(); ++i) {
        const auto& [flat, folded] = pattern[i];
        for (std::size_t k = 0; k < flat.size(); ++k) {
            const std::size_t next = (k + 1) % flat.size();
            out.push_back({{static_cast<int>(i), static_cast<int>(k)}, flat[k], flat[next], folded[k], folded[next]});
        }
    }
    return out;
}

bool meet_folded(const tile_side& a, const tile_side& b)
{
    return (a.folded_from - b.folded_to).norm() <= same_place && (a.folded_to - b.folded_from).norm() <= same_place;
}

bool meet_flat(const tile_side& a, const tile_side& b)
{
    return (a.flat_from - b.flat_to).norm() <= same_place && (a.flat_to - b.flat_from).norm() <= same_place;
}

// Joins the sides still free that have each other and nothing else to meet.
template <typename Meet>
void pair_up(std::vector<tile_side>& sides, bool hinges, Meet meet)
{
    const int count = static_cast<int>(sides.size());
    std::vector<std::vector<int>> found(sides.size());
    for (int i = 0; i < count; ++i)
        for (int j = i + 1; j < count; ++j) {
            const tile_side& a = sides[i];
            const tile_side& b = sides[j];
            if (a.partner >= 0 || b.partner >= 0 || a.at.tile == b.at.tile || !meet(a, b)) continue;
            found[i].push_back(j);
            found[j].push_back(i);
        }
    for (int i = 0; i < count; ++i)
        if (found[i].size() == 1 && found[found[i][0]].size() == 1) {
            sides[i].partner = found[i][0];
            sides[i].hinge = hinges;
        }
}

// The free side met on going round a corner of side i's tile, over the sides joined so far: from its start (step -1)
// or its end (step 1).
int round_corner(const std::vector<tile_side>& sides, const std::vector<int>& first, int i, int step)
{
    for (std::size_t n = 0; n < sides.size(); ++n) {
        const int tile = sides[i].at.tile;
        const int count = first[tile + 1] - first[tile];
        const int next = first[tile] + (sides[i].at.side + step + count) % count;
        if (sides[next].partner < 0) return next;
        i = sides[next].partner;
    }
    return -1;
}

// Where more than two sides lie on one edge, joins two that the tiles round both of its ends lead to.
void pair_round_corners(std::vector<tile_side>& sides)
{
    std::vector<int> first;
    for (int i = 0; i < static_cast<int>(sides.size()); ++i)
        if (sides[i].at.side == 0) first.push_back(i);
    first.push_back(static_cast<int>(sides.size()));
    std::vector<std::pair<int, int>> found;
    for (int i = 0; i < static_cast<int>(sides.size()); ++i) {
        if (sides[i].partner >= 0) continue;
        const int j = round_corner(sides, first, i, -1);
        if (i < j && j == round_corner(sides, first, i, 1) && meet_folded(sides[i], sides[j])) found.emplace_back(i, j);
    }
    for (const auto& [i, j] : found) {
        sides[i].partner = j;
        sides[j].partner = i;
    }
}

// Turn about the child's hinge line that brings it from its parent's plane to its own pose.
double fold_angle_of(const face& f, const face& parent)
{
    const vec3 a = lift(f.side_point(*f.hinge_side, 0));
    const vec3 axis = (lift(f.side_point(*f.hinge_side, 1)) - a).normalized();
    double sine = 0;
    double cosine = 0;
    for (const vec2& corner : f.flat) {
        const vec3 p = lift(corner) - a;
        const vec3 q = parent.rotation.transpose() * (f.to_folded(corner) - parent.offset) - a;
        sine += axis.dot(p.cross(q));
        cosine += p.dot(q) - axis.dot(p) * axis.dot(q);
    }
    return std::atan2(sine, cosine);
}

// Hangs every tile its sheet reaches from the root, nearest first.
void hang(net& n, int root, int sheet, std::vector<bool>& done)
{
    std::vector<int> queue{root};
    done[root] = true;
    for (std::size_t head = 0; head < queue.size(); ++head) {
        const int id = queue[head];
        n.faces[id].sheet = sheet;
        for (const face_side& s : n.faces[id].sides) {
            if (s.kind != side_kind::hinge || done[s.partner_face]) continue;
            done[s.partner_face] = true;
            n.faces[s.partner_face].parent = id;
            n.faces[s.partner_face].hinge_side = s.partner_side;
            queue.push_back(s.partner_face);
        }
    }
}

// Fills in the seams, hinges and fold order that the faces' sides and parents describe.
void list_joints(net& n)
{
    std::vector<int> depth(n.faces.size(), 0);
    for (const face& f : n.faces) {
        for (int up = f.parent; up >= 0; up = n.faces[up].parent) ++depth[f.id];
        for (int k = 0; k < f.corners(); ++k) {
            const face_side& s = f.sides[k];
            if (s.kind == side_kind::seam && std::pair{f.id, k} < std::pair{s.partner_face, s.partner_side})
                n.seams.push_back({f.id, k, s.partner_face, s.partner_side});
        }
        if (!f.hinge_side) continue;
        n.hinges.push_back({f.parent, f.sides[*f.hinge_side].partner_side, f.id, *f.hinge_side});
        n.fold_order.push_back(f.id);
    }
    std::stable_sort(n.fold_order.begin(), n.fold_order.end(), [&](int a, int b) { return depth[a] > depth[b]; });
}

net join_tiles(std::vector<pattern_tile> pattern)
{
    // a pattern with its first tile at rest is left alone, so that reading one again changes nothing
    if (pattern_tile& root = pattern[0]; furthest(root, Eigen::Isometry3d::Identity()) > at_rest) {
        const Eigen::Isometry3d home = best_fit(root).inverse(Eigen::Isometry);
        for (pattern_tile& t : pattern)
            for (vec3& p : t.folded) p = home * p;
        std::transform(root.flat.begin(), root.flat.end(), root.folded.begin(), lift);
    }

    std::vector<tile_side> sides = sides_of(pattern);
    pair_up(sides, true, [](const tile_side& a, const tile_side& b) { return meet_flat(a, b) && meet_folded(a, b); });
    pair_up(sides, false, meet_folded);
    pair_round_corners(sides);

    net out;
    for (std::size_t i = 0; i < pattern.size(); ++i) {
        face f;
        f.id = static_cast<int>(i);
        f.role = i == 0 ? face_role::centre : face_role::flap;
        f.flat = pattern[i].flat;
        f.folded = pattern[i].folded;
        if (i > 0) {
            const Eigen::Isometry3d pose = best_fit(pattern[i]);
            f.rotation = pose.linear();
            f.offset = pose.translation();
        }
        f.sides.resize(f.flat.size(), {side_kind::boundary, -1, -1});
        out.faces.push_back(std::move(f));
    }
    for (const tile_side& s : sides) {
        if (s.partner < 0) continue;
        const side_ref to = sides[s.partner].at;
        out.faces[s.at.tile].sides[s.at.side] = {s.hinge ? side_kind::hinge : side_kind::seam, to.tile, to.side};
    }

    std::vector<bool> done(pattern.size(), false);
    int sheets = 0;
    for (const face& f : out.faces)
        if (!done[f.id]) hang(out, f.id, sheets++, done);
    for (face& f : out.faces) {
        if (f.parent >= 0) f.fold_angle = fold_angle_of(f, out.faces[f.parent]);
        for (int k = 0; k < f.corners(); ++k) {
            face_side& s = f.sides[k];
            const bool to_parent = f.hinge_side == k;
            const bool to_child = s.kind == side_kind::hinge && out.faces[s.partner_face].parent == f.id &&
                                  out.faces[s.partner_face].hinge_side == s.partner_side;
            if (s.kind == side_kind::hinge && !to_parent && !to_child) s.kind = side_kind::seam;
        }
    }
    list_joints(out);
    return out;
}

}  // namespace

net net_from_pattern(const std::vector<pattern_tile>& pattern)
{
    if (pattern.empty()) throw std::runtime_error{"pattern: no tiles"};
    for (std::size_t i = 0; i < pattern.size(); ++i) check(pattern[i], i);
    check_apart(pattern);
    return join_tiles(pattern);
}

}  // namespace chitos
