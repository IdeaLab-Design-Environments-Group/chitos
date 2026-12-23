#include "mesh_steps.hpp"

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <limits>
#include <map>
#include <numeric>
#include <queue>
#include <random>
#include <stdexcept>
#include <string>
#include <tuple>
#include <utility>

#include <Eigen/Geometry>
#include <clipper2/clipper.h>

#include "chitos/mesh.hpp"

namespace chitos {

namespace {

constexpr double plane_tolerance = 1e-7;    // of the mesh's extent, for meshes unfolded as given
constexpr double overlap_tolerance = 1e-6;  // how deep two tiles may reach into one another, of the longest side
constexpr double sheet_gap = 0.2;           // between sheets, of the longest side
constexpr int clip_precision = 8;
constexpr int max_attempts = 2000;
constexpr int min_attempts = 8;
constexpr double attempt_work = 2e6;  // attempts times tiles squared

double cross2(const vec2& a, const vec2& b) { return a.x() * b.y() - a.y() * b.x(); }

vec3 lift(const vec2& p) { return {p.x(), p.y(), 0}; }

double segment_distance(const vec2& p, const vec2& a, const vec2& b)
{
    const vec2 d = b - a;
    const double t = std::clamp((p - a).dot(d) / d.squaredNorm(), 0.0, 1.0);
    return (p - a - t * d).norm();
}

struct bounds {
    vec2 lo;
    vec2 hi;
};

bounds bounds_of(const std::vector<vec2>& ring)
{
    bounds b{ring[0], ring[0]};
    for (const vec2& p : ring) {
        b.lo = b.lo.cwiseMin(p);
        b.hi = b.hi.cwiseMax(p);
    }
    return b;
}

// A tile in its own plane: corner 0 at the origin, side 0 along x, its outside up.
struct plane_tile {
    std::vector<vec2> flat;
    Eigen::Matrix3d axes;  // own frame to mesh space
    vec3 origin;
    double area{};
};

plane_tile in_plane(const tile_mesh& m, int tile)
{
    const std::vector<int>& ring = m.corners[tile];
    plane_tile out;
    const vec3 z = area_normal(m.points, ring).normalized();
    const vec3 edge = m.points[ring[1]] - m.points[ring[0]];
    const vec3 x = (edge - z * z.dot(edge)).normalized();
    out.axes << x, z.cross(x), z;
    out.origin = m.points[ring[0]];
    for (const int v : ring) out.flat.push_back((out.axes.transpose() * (m.points[v] - out.origin)).head<2>());
    out.area = ring_area(out.flat);
    return out;
}

// Which joint a growing sheet takes next.
enum class growth { breadth_first, longest_side, random };

struct placed_tile {
    int tile{};
    int parent{-1};       // tile, not position in the sheet
    int parent_side{-1};
    int hinge_side{-1};
    std::vector<vec2> flat;
    bounds box;
};

using sheet = std::vector<placed_tile>;  // in the order placed, root first

class unfolder {
public:
    explicit unfolder(const tile_mesh& m) : m_{m}
    {
        for (int i = 0; i < m.tiles(); ++i) {
            tiles_.push_back(in_plane(m, i));
            for (std::size_t k = 0; k < tiles_[i].flat.size(); ++k) longest_ = std::max(longest_, side_length(i, static_cast<int>(k)));
        }
    }

    const plane_tile& tile(int i) const { return tiles_[i]; }
    double longest_side() const { return longest_; }

    // Tries roots and trees until one sheet holds the whole piece, else keeps the fewest sheets seen.
    std::vector<sheet> lay_piece(const std::vector<int>& piece) const
    {
        const double n = static_cast<double>(piece.size());
        const int attempts = std::clamp(static_cast<int>(attempt_work / (n * n)), min_attempts, max_attempts);
        std::vector<int> roots = piece;
        std::stable_sort(roots.begin(), roots.end(), [&](int a, int b) { return tiles_[a].area > tiles_[b].area * (1 + 1e-9); });
        std::mt19937 rng{1};
        std::vector<sheet> best;
        for (int i = 0; i < attempts; ++i) {
            const int round = i / static_cast<int>(roots.size());
            const growth rule = round == 0 ? growth::breadth_first : round == 1 ? growth::longest_side : growth::random;
            std::vector<sheet> sheets = lay(roots, roots[i % roots.size()], rule, rng);
            if (best.empty() || sheets.size() < best.size()) best = std::move(sheets);
            if (best.size() == 1) break;
        }
        return best;
    }

private:
    double side_length(int tile, int side) const
    {
        const std::vector<vec2>& f = tiles_[tile].flat;
        return (f[(side + 1) % f.size()] - f[side]).norm();
    }

    std::vector<sheet> lay(const std::vector<int>& piece, int root, growth rule, std::mt19937& rng) const
    {
        std::vector<sheet> out;
        std::vector<bool> done(tiles_.size(), false);
        for (std::size_t next = 0; root >= 0;) {
            out.push_back(grow(root, rule, done, rng));
            root = -1;
            for (; next < piece.size() && root < 0; ++next)
                if (!done[piece[next]]) root = piece[next];
        }
        return out;
    }

    // Adds tiles across joints for as long as one fits beside those already there. A joint that overlaps now
    // always will, so each is tried once.
    sheet grow(int root, growth rule, std::vector<bool>& done, std::mt19937& rng) const
    {
        using joint = std::tuple<double, int, int, int>;  // rank, age, tile, side
        std::priority_queue<joint, std::vector<joint>, std::greater<>> open;
        sheet out;
        std::vector<int> where(tiles_.size(), -1);
        int age = 0;
        const auto add = [&](placed_tile t) {
            const int id = t.tile;
            done[id] = true;
            where[id] = static_cast<int>(out.size());
            out.push_back(std::move(t));
            for (int k = 0; k < static_cast<int>(m_.partners[id].size()); ++k) {
                if (m_.partners[id][k].tile < 0) continue;
                const double rank = rule == growth::breadth_first  ? 0.0
                                    : rule == growth::longest_side ? -std::round(side_length(id, k) / longest_ * 1e6)
                                                                   : static_cast<double>(rng());
                open.emplace(rank, age++, id, k);
            }
        };
        add({root, -1, -1, -1, tiles_[root].flat, bounds_of(tiles_[root].flat)});
        while (!open.empty()) {
            const auto [rank, order, from, side] = open.top();
            open.pop();
            const side_ref to = m_.partners[from][side];
            if (done[to.tile]) continue;
            placed_tile t = beside(out[where[from]], side, to);
            if (std::none_of(out.begin(), out.end(), [&](const placed_tile& o) { return overlap(o, t); })) add(std::move(t));
        }
        return out;
    }

    placed_tile beside(const placed_tile& parent, int side, side_ref to) const
    {
        const std::vector<vec2>& own = tiles_[to.tile].flat;
        const vec2 a = parent.flat[(side + 1) % parent.flat.size()];
        const vec2 b = parent.flat[side];
        const std::size_t end = (to.side + 1) % own.size();
        const vec2 from = (own[end] - own[to.side]).normalized();
        const vec2 onto = (b - a).normalized();
        Eigen::Matrix2d turn;
        turn << from.dot(onto), -cross2(from, onto), cross2(from, onto), from.dot(onto);
        placed_tile t{to.tile, parent.tile, side, to.side, {}, {}};
        for (const vec2& p : own) t.flat.push_back(turn * (p - own[to.side]) + a);
        t.flat[to.side] = a;
        t.flat[end] = b;
        t.box = bounds_of(t.flat);
        return t;
    }

    bool overlap(const placed_tile& a, const placed_tile& b) const
    {
        const double slack = 1e-9 * longest_;
        if ((a.box.lo.array() > b.box.hi.array() - slack).any() || (b.box.lo.array() > a.box.hi.array() - slack).any()) return false;
        return rings_overlap(a.flat, b.flat, longest_, overlap_tolerance);
    }

    const tile_mesh& m_;
    std::vector<plane_tile> tiles_;
    double longest_{};
};

std::vector<std::vector<int>> connected_pieces(const tile_mesh& m)
{
    std::vector<std::vector<int>> out;
    std::vector<bool> seen(m.corners.size(), false);
    for (int i = 0; i < m.tiles(); ++i) {
        if (seen[i]) continue;
        std::vector<int> piece{i};
        seen[i] = true;
        for (std::size_t head = 0; head < piece.size(); ++head)
            for (const side_ref& s : m.partners[piece[head]])
                if (s.tile >= 0 && !seen[s.tile]) {
                    seen[s.tile] = true;
                    piece.push_back(s.tile);
                }
        std::sort(piece.begin(), piece.end());
        out.push_back(std::move(piece));
    }
    return out;
}

// Turn about the child's hinge line, taking the parent's normal to the child's.
double fold_angle_of(const tile_mesh& m, const unfolder& u, const placed_tile& t)
{
    const std::vector<int>& ring = m.corners[t.tile];
    const vec3 axis = (m.points[ring[(t.hinge_side + 1) % ring.size()]] - m.points[ring[t.hinge_side]]).normalized();
    const vec3 from = u.tile(t.parent).axes.col(2);
    const vec3 to = u.tile(t.tile).axes.col(2);
    return std::atan2(axis.dot(from.cross(to)), from.dot(to));
}

void fold(face& f, const face& parent)
{
    const vec3 a = lift(f.side_point(*f.hinge_side, 0));
    const vec3 axis = (lift(f.side_point(*f.hinge_side, 1)) - a).normalized();
    const Eigen::Matrix3d turn = Eigen::AngleAxisd{f.fold_angle, axis}.toRotationMatrix();
    f.rotation = parent.rotation * turn;
    f.offset = parent.rotation * (a - turn * a) + parent.offset;
}

net assemble(const tile_mesh& m, const unfolder& u, std::vector<sheet> sheets)
{
    const auto area_of = [&](const sheet& s) {
        return std::accumulate(s.begin(), s.end(), 0.0, [&](double sum, const placed_tile& t) { return sum + u.tile(t.tile).area; });
    };
    std::stable_sort(sheets.begin(), sheets.end(), [&](const sheet& a, const sheet& b) { return area_of(a) > area_of(b) * (1 + 1e-9); });

    std::vector<int> id_of(m.corners.size());
    int next = 0;
    for (const sheet& s : sheets)
        for (const placed_tile& t : s) id_of[t.tile] = next++;

    const plane_tile& base = u.tile(sheets[0][0].tile);
    net out;
    double right = 0;
    double bottom = 0;
    for (int i = 0; i < static_cast<int>(sheets.size()); ++i) {
        bounds box = sheets[i][0].box;
        for (const placed_tile& t : sheets[i]) box = {box.lo.cwiseMin(t.box.lo), box.hi.cwiseMax(t.box.hi)};
        if (i == 0) bottom = box.lo.y();
        const vec2 shift = i == 0 ? vec2::Zero() : vec2{right + sheet_gap * u.longest_side() - box.lo.x(), bottom - box.lo.y()};
        right = box.hi.x() + shift.x();
        for (const placed_tile& t : sheets[i]) {
            face f;
            f.id = static_cast<int>(out.faces.size());
            f.role = f.id == 0 ? face_role::centre : face_role::flap;
            f.sheet = i;
            for (const vec2& p : t.flat) f.flat.push_back(p + shift);
            for (int k = 0; k < f.corners(); ++k) {
                const side_ref to = m.partners[t.tile][k];
                if (to.tile < 0) f.sides.push_back({side_kind::boundary, -1, -1});
                else f.sides.push_back({side_kind::seam, id_of[to.tile], to.side});
            }
            if (t.parent < 0) {
                const plane_tile& own = u.tile(t.tile);
                if (i > 0) {
                    f.rotation = base.axes.transpose() * own.axes;
                    f.offset = base.axes.transpose() * (own.origin - base.origin) - f.rotation * lift(shift);
                }
            } else {
                face& parent = out.faces[id_of[t.parent]];
                f.parent = parent.id;
                f.hinge_side = t.hinge_side;
                f.sides[t.hinge_side].kind = side_kind::hinge;
                parent.sides[t.parent_side].kind = side_kind::hinge;
                f.fold_angle = fold_angle_of(m, u, t);
                fold(f, parent);
            }
            for (const vec2& p : f.flat) f.folded.push_back(f.to_folded(p));
            out.faces.push_back(std::move(f));
        }
    }
    list_joints(out);
    return out;
}

[[noreturn]] void reject(std::size_t face, const char* why)
{
    throw std::runtime_error{"mesh: face " + std::to_string(face + 1) + " " + why};
}

void check_faces(const mesh& m, double tol)
{
    if (m.faces.empty()) throw std::runtime_error{"mesh: no faces"};
    for (std::size_t i = 0; i < m.faces.size(); ++i) {
        const std::vector<int>& f = m.faces[i];
        if (f.size() < 3) reject(i, "needs at least three corners");
        for (const int v : f)
            if (v < 0 || v >= static_cast<int>(m.vertices.size())) reject(i, "has a bad vertex index");
        const vec3 n = area_normal(m.vertices, f);
        if (!(n.norm() > tol * tol)) reject(i, "has no area");
        for (const int v : f)
            if (std::abs(n.normalized().dot(m.vertices[v] - m.vertices[f[0]])) > tol) reject(i, "is not planar");
    }
}

double signed_volume(const mesh& m)
{
    double v = 0;
    for (const std::vector<int>& f : m.faces)
        for (std::size_t k = 1; k + 1 < f.size(); ++k)
            v += m.vertices[f[0]].dot(m.vertices[f[k]].cross(m.vertices[f[k + 1]])) / 6;
    return v;
}

}  // namespace

double ring_area(const std::vector<vec2>& ring)
{
    double sum = 0;
    for (std::size_t i = 0; i < ring.size(); ++i) sum += cross2(ring[i], ring[(i + 1) % ring.size()]) / 2;
    return sum;
}

bool rings_overlap(const std::vector<vec2>& a, const std::vector<vec2>& b, double unit, double tol)
{
    const auto path = [unit](const std::vector<vec2>& ring) {
        Clipper2Lib::PathD out;
        for (const vec2& p : ring) out.emplace_back(p.x() / unit, p.y() / unit);
        return out;
    };
    const Clipper2Lib::PathsD shared = Clipper2Lib::Intersect({path(a)}, {path(b)}, Clipper2Lib::FillRule::NonZero, clip_precision);
    return std::any_of(shared.begin(), shared.end(), [tol](const Clipper2Lib::PathD& p) {
        return 2 * std::abs(Clipper2Lib::Area(p)) > tol * Clipper2Lib::Length(p, true);
    });
}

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

vec3 area_normal(const std::vector<vec3>& points, const std::vector<int>& ring)
{
    vec3 n = vec3::Zero();
    const vec3& o = points[ring[0]];
    for (std::size_t k = 1; k + 1 < ring.size(); ++k) n += (points[ring[k]] - o).cross(points[ring[k + 1]] - o);
    return n;
}

net lay_flat(const tile_mesh& m)
{
    const unfolder u{m};
    std::vector<sheet> sheets;
    for (const std::vector<int>& piece : connected_pieces(m))
        for (sheet& s : u.lay_piece(piece)) sheets.push_back(std::move(s));
    return assemble(m, u, std::move(sheets));
}

net unfold(const mesh& m)
{
    double extent = 0;
    for (const vec3& p : m.vertices) extent = std::max(extent, (p - m.vertices.front()).norm());
    const double tol = plane_tolerance * extent;
    check_faces(m, tol);

    tile_mesh tiles{m.vertices, m.faces, {}};
    std::map<std::pair<int, int>, side_ref> directed;
    for (int i = 0; i < tiles.tiles(); ++i) {
        const std::vector<int>& f = m.faces[i];
        for (int k = 0; k < static_cast<int>(f.size()); ++k)
            if (!directed.emplace(std::pair{f[k], f[(k + 1) % f.size()]}, side_ref{i, k}).second)
                throw std::runtime_error{"mesh: edge used twice the same way; faces must all be CCW seen from outside"};
        if (touches_itself(in_plane(tiles, i).flat, tol)) reject(i, "touches itself");
    }
    bool closed = true;
    for (const std::vector<int>& f : m.faces) {
        std::vector<side_ref>& partners = tiles.partners.emplace_back();
        for (std::size_t k = 0; k < f.size(); ++k) {
            const auto it = directed.find({f[(k + 1) % f.size()], f[k]});
            partners.push_back(it == directed.end() ? side_ref{} : it->second);
            closed = closed && it != directed.end();
        }
    }
    if (closed && signed_volume(m) <= 0) throw std::runtime_error{"mesh: faces must be CCW seen from outside"};
    return lay_flat(tiles);
}

}  // namespace chitos
