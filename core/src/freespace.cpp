#include "chitos/freespace.hpp"

#include <algorithm>
#include <cmath>
#include <map>
#include <utility>

#include <CDT.h>
#include <clipper2/clipper.h>

namespace chitos {

namespace {

constexpr int clip_precision = 6;
constexpr double miter_limit = 2.0;
constexpr double eps = 1e-9;
constexpr int circle_sides = 32;
constexpr double least_inset = 0.05;  // share of the gaps below which a sliver keeps its outline

double cross(const vec2& a, const vec2& b) { return a.x() * b.y() - a.y() * b.x(); }

vec2 left_normal(const vec2& d) { return {-d.y(), d.x()}; }

double signed_area(const polygon& ring)
{
    double sum = 0;
    for (std::size_t i = 0; i < ring.size(); ++i) sum += cross(ring[i], ring[(i + 1) % ring.size()]);
    return sum / 2;
}

polygon oriented(polygon ring, bool ccw)
{
    if ((signed_area(ring) > 0) != ccw) std::reverse(ring.begin(), ring.end());
    return ring;
}

Clipper2Lib::PathD to_path(const polygon& ring)
{
    Clipper2Lib::PathD path;
    path.reserve(ring.size());
    for (const vec2& p : oriented(ring, true)) path.emplace_back(p.x(), p.y());
    return path;
}

polygon to_ring(const Clipper2Lib::PathD& path)
{
    polygon ring;
    ring.reserve(path.size());
    for (const auto& p : path) ring.emplace_back(p.x, p.y);
    return ring;
}

Clipper2Lib::PathsD inflate(const Clipper2Lib::PathsD& paths, double margin)
{
    using namespace Clipper2Lib;
    return InflatePaths(paths, margin, JoinType::Miter, EndType::Polygon, miter_limit, clip_precision);
}

void collect(const Clipper2Lib::PolyPathD& node, region& r)
{
    for (const auto& child : node) {
        const polygon ring = to_ring(child->Polygon());
        if (child->IsHole())
            r.holes.push_back(oriented(ring, false));
        else
            r.outer.push_back(oriented(ring, true));
        collect(*child, r);
    }
}

template <typename Visit>
void each_ring(const region& r, Visit visit)
{
    for (const polygon& p : r.outer) visit(p);
    for (const polygon& p : r.holes) visit(p);
}

// Whether the boxes around a-b and c-d are apart by more than any tolerance used here.
bool boxes_apart(const vec2& a, const vec2& b, const vec2& c, const vec2& d)
{
    constexpr double slack = 4 * eps;
    return std::max(a.x(), b.x()) + slack < std::min(c.x(), d.x()) || std::max(c.x(), d.x()) + slack < std::min(a.x(), b.x()) ||
           std::max(a.y(), b.y()) + slack < std::min(c.y(), d.y()) || std::max(c.y(), d.y()) + slack < std::min(a.y(), b.y());
}

bool on_segment(const vec2& p, const vec2& a, const vec2& b)
{
    if (boxes_apart(p, p, a, b)) return false;
    const vec2 d = b - a;
    const double len = d.norm();
    if (len < eps) return (p - a).norm() <= eps;
    if (std::abs(cross(d, p - a)) / len > eps) return false;
    const double t = d.dot(p - a) / (len * len);
    return t >= -eps / len && t <= 1 + eps / len;
}

template <typename Visit>
void each_side(const polygon& ring, Visit visit)
{
    for (std::size_t i = 0, last = ring.size() - 1; i < ring.size(); last = i++) visit(ring[last], ring[i]);
}

// Winding number of ring around p; CCW counts +1.
int winding(const polygon& ring, const vec2& p)
{
    int w = 0;
    each_side(ring, [&](const vec2& a, const vec2& b) {
        if ((a.y() <= p.y()) == (b.y() <= p.y())) return;
        const double side = cross(b - a, p - a);
        if (a.y() <= p.y()) w += side > 0 ? 1 : 0;
        else w -= side < 0 ? 1 : 0;
    });
    return w;
}

bool on_ring(const polygon& ring, const vec2& p)
{
    bool on = false;
    each_side(ring, [&](const vec2& a, const vec2& b) { on = on || on_segment(p, a, b); });
    return on;
}

// Parameters along a->b where it meets the ring edge c->d.
void add_crossings(const vec2& a, const vec2& b, const vec2& c, const vec2& d, std::vector<double>& ts)
{
    if (boxes_apart(a, b, c, d)) return;
    const vec2 ab = b - a;
    const double len2 = ab.squaredNorm();
    for (const vec2& q : {c, d})
        if (on_segment(q, a, b)) ts.push_back(ab.dot(q - a) / len2);
    const vec2 cd = d - c;
    const double denom = cross(ab, cd);
    if (std::abs(denom) < eps) return;
    const double t = cross(c - a, cd) / denom;
    const double u = cross(c - a, ab) / denom;
    if (t > 0 && t < 1 && u >= 0 && u <= 1) ts.push_back(t);
}

triangulation from_cdt(const CDT::Triangulation<double>& cdt)
{
    triangulation t;
    t.vertices.reserve(cdt.vertices.size());
    for (const auto& v : cdt.vertices) t.vertices.emplace_back(v.x, v.y);
    t.triangles.reserve(cdt.triangles.size());
    for (const auto& tri : cdt.triangles)
        t.triangles.push_back({static_cast<int>(tri.vertices[0]), static_cast<int>(tri.vertices[1]),
                               static_cast<int>(tri.vertices[2])});

    // CDT orders neighbours differently, so pair triangles up by shared edge instead
    std::map<std::pair<int, int>, std::pair<int, int>> open;
    t.neighbours.assign(t.triangles.size(), {-1, -1, -1});
    for (int i = 0; i < static_cast<int>(t.triangles.size()); ++i)
        for (int k = 0; k < 3; ++k) {
            const int a = t.triangles[i][k];
            const int b = t.triangles[i][(k + 1) % 3];
            const auto key = std::minmax(a, b);
            if (cdt.fixedEdges.count(CDT::Edge(a, b))) continue;
            const auto it = open.find(key);
            if (it == open.end()) {
                open.emplace(key, std::pair{i, k});
                continue;
            }
            t.neighbours[i][k] = it->second.first;
            t.neighbours[it->second.first][it->second.second] = i;
            open.erase(it);
        }
    return t;
}

}  // namespace

region free_region(const polygon& tile, const std::vector<obstacle>& obstacles, double margin)
{
    using namespace Clipper2Lib;
    const PathsD inset = inflate({to_path(tile)}, -margin);
    PathsD plain;
    PathsD blocked;
    for (const obstacle& o : obstacles) {
        if (o.openings.empty()) {
            plain.push_back(to_path(o.body));
            continue;
        }
        PathsD openings;
        for (const polygon& w : o.openings) openings.push_back(to_path(w));
        for (PathD& path : Difference(inflate({to_path(o.body)}, margin), openings, FillRule::NonZero, clip_precision))
            blocked.push_back(std::move(path));
    }
    // grown together, so that obstacles that touch leave no notch between them
    for (PathD& path : inflate(Union(plain, FillRule::NonZero, clip_precision), margin)) blocked.push_back(std::move(path));

    PolyTreeD tree;
    BooleanOp(ClipType::Difference, FillRule::NonZero, inset, blocked, tree, clip_precision);
    region r;
    collect(tree, r);
    return r;
}

polygon counter_clockwise(polygon ring) { return oriented(std::move(ring), true); }

polygon inset(const polygon& ring, const std::vector<double>& gaps)
{
    const std::size_t n = ring.size();
    const double inward = signed_area(ring) >= 0 ? 1 : -1;
    std::vector<vec2> normals;
    for (std::size_t i = 0; i < n; ++i) normals.push_back(inward * left_normal(ring[(i + 1) % n] - ring[i]).normalized());
    for (double share = 1; share > least_inset; share /= 2) {
        polygon out;
        for (std::size_t i = 0; i < n; ++i) {
            const std::size_t before = (i + n - 1) % n;
            const vec2& e = normals[before];
            const vec2& f = normals[i];
            const double det = cross(e, f);
            // where the two moved sides meet; on a straight line they only move along
            const vec2 by = std::abs(det) < eps ? vec2{f * gaps[i]}
                                                : vec2{(gaps[before] * f.y() - gaps[i] * e.y()) / det, (gaps[i] * e.x() - gaps[before] * f.x()) / det};
            out.push_back(ring[i] + share * by);
        }
        bool intact = true;
        for (std::size_t i = 0; i < n; ++i)
            intact = intact && (ring[(i + 1) % n] - ring[i]).dot(out[(i + 1) % n] - out[i]) > 0;
        if (intact) return out;
    }
    return ring;
}

double segment_distance(const vec2& q, const vec2& a, const vec2& b)
{
    const vec2 d = b - a;
    const double t = d.squaredNorm() > 0 ? std::clamp((q - a).dot(d) / d.squaredNorm(), 0.0, 1.0) : 0.0;
    return (q - (a + t * d)).norm();
}

bool well_inside(const polygon& ring, const vec2& p, double clearance)
{
    if (!contains(ring, p)) return false;
    for (std::size_t i = 0; i < ring.size(); ++i)
        if (segment_distance(p, ring[i], ring[(i + 1) % ring.size()]) < clearance) return false;
    return true;
}

polygon grown(const polygon& ring, double margin)
{
    polygon best;
    for (const auto& path : inflate({to_path(ring)}, margin)) {
        polygon out = to_ring(path);
        if (best.empty() || std::abs(signed_area(out)) > std::abs(signed_area(best))) best = std::move(out);
    }
    return best;
}

polygon circle_polygon(const vec2& centre, double radius)
{
    const double r = radius / std::cos(M_PI / circle_sides);
    polygon out;
    for (int i = 0; i < circle_sides; ++i) {
        const double a = 2 * M_PI * i / circle_sides;
        out.push_back(centre + r * vec2(std::cos(a), std::sin(a)));
    }
    return out;
}

double shared_area(const polygon& a, const polygon& b)
{
    using namespace Clipper2Lib;
    return std::abs(Area(Intersect({to_path(a)}, {to_path(b)}, FillRule::NonZero, clip_precision)));
}

double area(const region& r)
{
    double sum = 0;
    for (const polygon& p : r.outer) sum += std::abs(signed_area(p));
    for (const polygon& p : r.holes) sum -= std::abs(signed_area(p));
    return sum;
}

bool contains(const polygon& ring, const vec2& p) { return winding(ring, p) > 0 || on_ring(ring, p); }

bool contains(const region& r, const vec2& p)
{
    // winding rather than outer/hole tests, so islands inside holes work
    int w = 0;
    each_ring(r, [&](const polygon& ring) { w += winding(ring, p); });
    if (w > 0) return true;
    bool edge = false;
    each_ring(r, [&](const polygon& ring) { edge = edge || on_ring(ring, p); });
    return edge;
}

std::vector<std::pair<double, double>> free_stretches(const region& r, const vec2& a, const vec2& b)
{
    std::vector<std::pair<double, double>> out;
    const double length = (b - a).norm();
    if (length < eps) {
        if (contains(r, a)) out.push_back({0, length});
        return out;
    }
    std::vector<double> ts{0, 1};
    each_ring(r, [&](const polygon& ring) {
        each_side(ring, [&](const vec2& c, const vec2& d) { add_crossings(a, b, c, d, ts); });
    });
    for (double& t : ts) t = std::clamp(t, 0.0, 1.0);
    std::sort(ts.begin(), ts.end());
    bool open = false;
    for (std::size_t i = 0; i + 1 < ts.size(); ++i) {
        if (ts[i + 1] - ts[i] < eps) continue;
        const bool inside = contains(r, a + (b - a) * ((ts[i] + ts[i + 1]) / 2));
        if (inside && open) out.back().second = ts[i + 1] * length;
        if (inside && !open) out.push_back({ts[i] * length, ts[i + 1] * length});
        open = inside;
    }
    return out;
}

bool segment_inside(const region& r, const vec2& a, const vec2& b)
{
    const auto free = free_stretches(r, a, b);
    const double length = (b - a).norm();
    return free.size() == 1 && free.front().second - free.front().first >= length * (1 - 4 * eps);
}

std::vector<corner> free_corners(const region& r)
{
    // free space lies left of every ring edge: outers CCW, holes CW
    std::vector<corner> corners;
    each_ring(r, [&](const polygon& ring) {
        const std::size_t n = ring.size();
        for (std::size_t i = 0; i < n; ++i) {
            const vec2& prev = ring[(i + n - 1) % n];
            const vec2& here = ring[i];
            const vec2& next = ring[(i + 1) % n];
            const vec2 d_in = (here - prev).normalized();
            const vec2 d_out = (next - here).normalized();
            if (cross(d_in, d_out) >= -eps) continue;
            corners.push_back({here, (left_normal(d_in) + left_normal(d_out)).normalized()});
        }
    });
    return corners;
}

triangulation triangulate(const region& r)
{
    std::vector<CDT::V2d<double>> points;
    std::vector<CDT::Edge> edges;
    each_ring(r, [&](const polygon& ring) {
        const auto first = static_cast<CDT::VertInd>(points.size());
        const auto n = static_cast<CDT::VertInd>(ring.size());
        for (const vec2& p : ring) points.emplace_back(p.x(), p.y());
        for (CDT::VertInd i = 0; i < n; ++i) edges.emplace_back(first + i, first + (i + 1) % n);
    });
    if (points.size() < 3) return {};
    CDT::RemoveDuplicatesAndRemapEdges(points, edges);
    CDT::Triangulation<double> cdt;
    cdt.insertVertices(points);
    cdt.insertEdges(edges);
    cdt.eraseOuterTrianglesAndHoles();
    return from_cdt(cdt);
}

int locate(const triangulation& t, const vec2& p)
{
    for (int i = 0; i < static_cast<int>(t.triangles.size()); ++i) {
        const auto& v = t.triangles[i];
        bool inside = true;
        for (int k = 0; k < 3 && inside; ++k) {
            const vec2& a = t.vertices[v[k]];
            const vec2& b = t.vertices[v[(k + 1) % 3]];
            inside = cross(b - a, p - a) >= -eps * (b - a).norm();
        }
        if (inside) return i;
    }
    return -1;
}

}  // namespace chitos
