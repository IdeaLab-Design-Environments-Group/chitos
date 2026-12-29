#include "mesh/mesh_steps.hpp"

#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <numeric>
#include <set>
#include <stdexcept>
#include <tuple>
#include <utility>

#include <Eigen/Geometry>

namespace chitos {

namespace {

constexpr double weld_tolerance = 1e-5;  // of the mesh's extent
constexpr double flat_volume = 1e-3;     // of area^1.5: less than this encloses nothing

// One side of a face, keyed by its two ends.
struct half_edge {
    std::uint64_t ends{};  // the lower point first
    int face{};
    int side{};
    bool forward{};  // runs from the lower point to the higher

    int lo() const { return static_cast<int>(ends >> 32); }
    int hi() const { return static_cast<int>(ends & 0xffffffff); }
};

template <typename Ring>
std::vector<half_edge> sorted_edges(const std::vector<Ring>& faces)
{
    std::vector<half_edge> out;
    out.reserve(3 * faces.size());
    for (int i = 0; i < static_cast<int>(faces.size()); ++i) {
        const int n = static_cast<int>(faces[i].size());
        for (int k = 0; k < n; ++k) {
            const auto [lo, hi] = std::minmax({faces[i][k], faces[i][(k + 1) % n]});
            out.push_back({static_cast<std::uint64_t>(lo) << 32 | static_cast<std::uint64_t>(hi), i, k, faces[i][k] == lo});
        }
    }
    std::sort(out.begin(), out.end(), [](const half_edge& x, const half_edge& y) {
        return std::tie(x.ends, x.face, x.side) < std::tie(y.ends, y.face, y.side);
    });
    return out;
}

// Calls visit(first, last) for each run of sides on one edge.
template <typename Visit>
void each_edge(const std::vector<half_edge>& edges, Visit visit)
{
    for (auto first = edges.begin(); first != edges.end();) {
        const auto last = std::find_if(first, edges.end(), [&](const half_edge& e) { return e.ends != first->ends; });
        visit(first, last);
        first = last;
    }
}

// All corners within tol of one line.
bool is_sliver(const std::vector<vec3>& points, const std::vector<int>& f, double tol)
{
    std::size_t far_a = 0;
    std::size_t far_b = 0;
    double longest = 0;
    for (std::size_t i = 0; i < f.size(); ++i)
        for (std::size_t j : {std::size_t{0}, far_a})
            if (const double d = (points[f[i]] - points[f[j]]).norm(); d > longest) {
                longest = d;
                far_a = i;
                far_b = j;
            }
    return longest <= tol || std::all_of(f.begin(), f.end(), [&](int v) { return drop_foot(points[v], points[f[far_a]], points[f[far_b]]).distance <= tol; });
}

// Puts corners into open edges that another face's corner lies on, so both faces share the shorter edges.
int close_cracks(const std::vector<vec3>& points, std::vector<std::vector<int>>& faces, double tol)
{
    std::vector<std::vector<int>> open_sides(faces.size());
    std::vector<int> rim;
    each_edge(sorted_edges(faces), [&](auto first, auto last) {
        if (last - first != 1) return;
        open_sides[first->face].push_back(first->side);
        rim.push_back(first->lo());
        rim.push_back(first->hi());
    });
    std::sort(rim.begin(), rim.end(), [&](int a, int b) { return std::pair{points[a].x(), a} < std::pair{points[b].x(), b}; });
    rim.erase(std::unique(rim.begin(), rim.end()), rim.end());

    int added = 0;
    for (std::size_t i = 0; i < faces.size(); ++i) {
        if (open_sides[i].empty()) continue;
        const std::vector<int> f = faces[i];
        std::vector<int> ring;
        for (int k = 0; k < static_cast<int>(f.size()); ++k) {
            ring.push_back(f[k]);
            if (std::find(open_sides[i].begin(), open_sides[i].end(), k) == open_sides[i].end()) continue;
            const vec3& a = points[f[k]];
            const vec3& b = points[f[(k + 1) % f.size()]];
            const double lo = std::min(a.x(), b.x()) - tol;
            const double hi = std::max(a.x(), b.x()) + tol;
            std::vector<std::pair<double, int>> on_side;
            for (auto it = std::lower_bound(rim.begin(), rim.end(), lo, [&](int v, double x) { return points[v].x() < x; });
                 it != rim.end() && points[*it].x() <= hi; ++it) {
                if (std::find(f.begin(), f.end(), *it) != f.end() || std::find(ring.begin(), ring.end(), *it) != ring.end()) continue;
                const foot at = drop_foot(points[*it], a, b);
                if (at.distance <= tol && at.t > 0 && at.t < 1) on_side.emplace_back(at.t, *it);
            }
            std::sort(on_side.begin(), on_side.end());
            for (const auto& [t, v] : on_side) ring.push_back(v);
            added += static_cast<int>(on_side.size());
        }
        faces[i] = std::move(ring);
    }
    return added;
}

// Cuts a face into triangles by clipping the best shaped ear each time.
class ear_clipper {
public:
    // Corners within slack of an ear block it, so none is left to form a sliver on its own.
    ear_clipper(const std::vector<vec3>& points, std::vector<int> ring, double slack) : ring_{std::move(ring)}, slack_{slack}
    {
        const plane_axes flat{area_normal(corners_of(points, ring_))};
        for (const int v : ring_) flat_.push_back(flat(points[v] - points[ring_[0]]));
        measure();
    }

    void clip(std::vector<std::array<int, 3>>& out)
    {
        while (size() >= 3) {
            int best = best_ear();
            if (quality_[best] <= 0) {
                // an ear blocked earlier may be free by now
                measure();
                best = best_ear();
            }
            if (quality_[best] <= 0) {
                if (slack_ == 0) return;
                slack_ = 0;
                continue;
            }
            out.push_back({ring_[before(best)], ring_[best], ring_[after(best)]});
            ring_.erase(ring_.begin() + best);
            flat_.erase(flat_.begin() + best);
            quality_.erase(quality_.begin() + best);
            if (size() < 3) return;
            for (const int i : {(best + size() - 1) % size(), best % size()}) quality_[i] = quality(i);
        }
    }

private:
    void measure()
    {
        quality_.clear();
        for (int i = 0; i < size(); ++i) quality_.push_back(quality(i));
    }

    int size() const { return static_cast<int>(ring_.size()); }
    int before(int i) const { return (i + size() - 1) % size(); }
    int after(int i) const { return (i + 1) % size(); }
    int best_ear() const { return static_cast<int>(std::max_element(quality_.begin(), quality_.end()) - quality_.begin()); }

    // Height over longest side, 0 if the corner cannot be clipped.
    double quality(int i) const
    {
        const vec2& a = flat_[before(i)];
        const vec2& b = flat_[i];
        const vec2& c = flat_[after(i)];
        const double twice_area = cross2(b - a, c - b);
        const double longest = std::max({(b - a).squaredNorm(), (c - b).squaredNorm(), (a - c).squaredNorm()});
        if (twice_area <= 1e-9 * longest) return 0;
        for (const vec2& p : flat_) {
            if (p == a || p == b || p == c) continue;
            const auto inner = [&](const vec2& from, const vec2& to) { return cross2(to - from, p - from) >= -slack_ * (to - from).norm(); };
            if (inner(a, b) && inner(b, c) && inner(c, a)) return 0;
        }
        return twice_area / longest;
    }

    std::vector<int> ring_;
    std::vector<vec2> flat_;
    std::vector<double> quality_;
    double slack_;
};

struct union_find {
    std::vector<int> parent;

    explicit union_find(std::size_t n) : parent(n) { std::iota(parent.begin(), parent.end(), 0); }

    int root(int a)
    {
        while (parent[a] != a) a = parent[a] = parent[parent[a]];
        return a;
    }
    void join(int a, int b)
    {
        a = root(a);
        b = root(b);
        parent[std::max(a, b)] = std::min(a, b);
    }
};

// Volume seen from the middle of the surface; positive if the faces look outwards.
double enclosed_volume(const tri_mesh& m, const std::vector<int>& tris)
{
    vec3 middle = vec3::Zero();
    double area = 0;
    for (const int i : tris) {
        const auto& t = m.tris[i];
        const double a = normal_of(m, t).norm();
        middle += a * (m.points[t[0]] + m.points[t[1]] + m.points[t[2]]) / 3;
        area += a;
    }
    middle /= area;
    double v = 0;
    for (const int i : tris) v += normal_of(m, m.tris[i]).dot(m.points[m.tris[i][0]] - middle) / 6;
    return v;
}

// Makes neighbours agree on their outside, then turns each piece's outside outwards.
void orient(tri_mesh& m, std::vector<std::string>& notes)
{
    const int count = static_cast<int>(m.tris.size());
    struct link {
        int to{-1};
        bool agrees{};
    };
    std::vector<std::array<link, 3>> links(m.tris.size());
    int crowded = 0;
    each_edge(sorted_edges(m.tris), [&](auto a, auto last) {
        if (last - a > 2) ++crowded;
        if (last - a != 2) return;
        const auto b = a + 1;
        links[a->face][a->side] = {b->face, a->forward != b->forward};
        links[b->face][b->side] = {a->face, a->forward != b->forward};
    });
    if (crowded > 0) notes.push_back("cut the surface along " + std::to_string(crowded) + " edges shared by three or more faces");

    std::vector<int> turned(m.tris.size(), -1);  // 1 if the triangle must be reversed
    bool one_sided = false;
    int disagreeing = 0;
    int inside_out = 0;
    for (int seed = 0; seed < count; ++seed) {
        if (turned[seed] >= 0) continue;
        std::vector<int> piece{seed};
        turned[seed] = 0;
        for (std::size_t head = 0; head < piece.size(); ++head)
            for (link& l : links[piece[head]]) {
                if (l.to < 0) continue;
                const int want = l.agrees ? turned[piece[head]] : 1 - turned[piece[head]];
                if (turned[l.to] < 0) {
                    turned[l.to] = want;
                    piece.push_back(l.to);
                } else if (turned[l.to] != want) {
                    l.to = -1;  // seen from both triangles, so both let go
                    one_sided = true;
                }
            }
        double turned_area = 0;
        double area = 0;
        for (const int i : piece) {
            const double a = normal_of(m, m.tris[i]).norm() / 2;
            area += a;
            if (turned[i] == 1) turned_area += a;
        }
        const auto turn = [&](int i) {
            std::swap(m.tris[i][1], m.tris[i][2]);
            std::swap(links[i][0], links[i][2]);
        };
        const int odd = turned_area > area / 2 ? 0 : 1;  // the smaller part
        for (const int i : piece)
            if (turned[i] == odd) {
                ++disagreeing;
                turn(i);
            }
        if (enclosed_volume(m, piece) < -flat_volume * std::pow(area, 1.5)) {
            ++inside_out;
            for (const int i : piece) turn(i);
        }
    }
    if (disagreeing > 0) notes.push_back("turned " + std::to_string(disagreeing) + " faces to match their neighbours");
    if (inside_out > 0) notes.push_back("turned the surface, which was inside out");
    if (one_sided) notes.push_back("cut a one-sided surface open");

    // a vertex of its own for every fan, so surfaces that only touch come apart
    union_find corners(3 * m.tris.size());
    for (int i = 0; i < count; ++i)
        for (int k = 0; k < 3; ++k) {
            const int j = links[i][k].to;
            if (j < 0) continue;
            for (const int c : {k, (k + 1) % 3}) {
                const auto at = std::find(m.tris[j].begin(), m.tris[j].end(), m.tris[i][c]);
                corners.join(3 * i + c, 3 * j + static_cast<int>(at - m.tris[j].begin()));
            }
        }
    std::vector<int> vertex_of(3 * m.tris.size(), -1);
    std::vector<vec3> points;
    for (int c = 0; c < 3 * count; ++c) {
        int& fan = vertex_of[corners.root(c)];
        int& v = m.tris[c / 3][c % 3];
        if (fan < 0) {
            fan = static_cast<int>(points.size());
            points.push_back(m.points[v]);
        }
        v = fan;
    }
    m.points = std::move(points);
}

}  // namespace

vec3 normal_of(const tri_mesh& m, const std::array<int, 3>& t)
{
    return (m.points[t[1]] - m.points[t[0]]).cross(m.points[t[2]] - m.points[t[0]]);
}

std::vector<vec3> corners_of(const std::vector<vec3>& points, const std::vector<int>& ring)
{
    std::vector<vec3> out;
    for (const int v : ring) out.push_back(points[v]);
    return out;
}

vec3 area_normal(const std::vector<vec3>& ring)
{
    vec3 n = vec3::Zero();
    for (std::size_t k = 1; k + 1 < ring.size(); ++k) n += (ring[k] - ring[0]).cross(ring[k + 1] - ring[0]);
    return n;
}

plane_axes::plane_axes(const vec3& normal)
{
    const vec3 z = normal.normalized();
    x = z.unitOrthogonal();
    y = z.cross(x);
}

foot drop_foot(const vec3& p, const vec3& a, const vec3& b)
{
    const vec3 d = b - a;
    const double t = d.squaredNorm() > 0 ? std::clamp((p - a).dot(d) / d.squaredNorm(), 0.0, 1.0) : 0.0;
    return {t, (p - a - t * d).norm()};
}

double extent_of(const std::vector<vec3>& points)
{
    Eigen::AlignedBox3d box;
    for (const vec3& p : points) box.extend(p);
    return box.diagonal().norm();
}

std::vector<int> weld(const std::vector<vec3>& points, double tol)
{
    // sorted along a line that is square to no likely face, so few points share a place on it
    const vec3 line = vec3{0.61, 0.33, 0.72}.normalized();
    std::vector<std::pair<double, int>> order;
    for (int i = 0; i < static_cast<int>(points.size()); ++i) order.emplace_back(line.dot(points[i]), i);
    std::sort(order.begin(), order.end());
    std::vector<int> place(points.size());
    for (int k = 0; k < static_cast<int>(order.size()); ++k) place[order[k].second] = k;
    std::vector<int> out(points.size());
    for (int i = 0; i < static_cast<int>(points.size()); ++i) {
        out[i] = i;
        for (const int step : {-1, 1})
            for (int k = place[i] + step; k >= 0 && k < static_cast<int>(order.size()); k += step) {
                if (std::abs(order[k].first - order[place[i]].first) > 1.01 * tol) break;
                const int j = order[k].second;
                if (j < out[i] && out[j] == j && (points[j] - points[i]).norm() <= tol) out[i] = j;
            }
    }
    return out;
}

tri_neighbours neighbours_of(const tri_mesh& m)
{
    tri_neighbours out(m.tris.size(), {-1, -1, -1});
    each_edge(sorted_edges(m.tris), [&](auto a, auto last) {
        if (last - a != 2 || a->forward == (a + 1)->forward) return;
        out[a->face][a->side] = (a + 1)->face;
        out[(a + 1)->face][(a + 1)->side] = a->face;
    });
    return out;
}

tri_mesh subset(const tri_mesh& m, const std::vector<int>& tris)
{
    tri_mesh out;
    std::vector<int> id_of(m.points.size(), -1);
    for (const int i : tris) {
        std::array<int, 3> t = m.tris[i];
        for (int& v : t) {
            if (id_of[v] < 0) {
                id_of[v] = static_cast<int>(out.points.size());
                out.points.push_back(m.points[v]);
            }
            v = id_of[v];
        }
        out.tris.push_back(t);
    }
    return out;
}

tri_mesh clean_surface(const mesh& m, std::vector<std::string>& notes)
{
    // used vertices only, so a stray one does not stretch the tolerances
    std::vector<int> id_of(m.vertices.size(), -1);
    std::vector<vec3> points;
    std::vector<std::vector<int>> faces = m.faces;
    for (std::size_t i = 0; i < faces.size(); ++i)
        for (int& v : faces[i]) {
            if (v < 0 || v >= static_cast<int>(m.vertices.size()))
                throw std::runtime_error{"mesh: face " + std::to_string(i + 1) + " has a bad vertex index"};
            if (!m.vertices[v].allFinite()) throw std::runtime_error{"mesh: vertex " + std::to_string(v + 1) + " is not a number"};
            if (id_of[v] < 0) {
                id_of[v] = static_cast<int>(points.size());
                points.push_back(m.vertices[v]);
            }
            v = id_of[v];
        }
    if (points.empty()) throw std::runtime_error{"mesh: no faces"};

    const double tol = weld_tolerance * extent_of(points);
    const std::vector<int> same = weld(points, tol);
    // corners repeated exactly, as in every STL, are no fault worth telling
    std::set<std::array<double, 3>> given;
    for (const vec3& p : points) given.insert({p.x(), p.y(), p.z()});
    std::size_t distinct = 0;
    for (int i = 0; i < static_cast<int>(same.size()); ++i) distinct += same[i] == i ? 1 : 0;
    if (distinct < given.size()) notes.push_back("closed small gaps at " + std::to_string(given.size() - distinct) + " vertices");

    std::vector<std::vector<int>> kept;
    std::set<std::vector<int>> seen;
    for (std::vector<int>& f : faces) {
        for (int& v : f) v = same[v];
        f.erase(std::unique(f.begin(), f.end()), f.end());
        while (f.size() > 1 && f.front() == f.back()) f.pop_back();
        std::vector<int> key = f;
        std::sort(key.begin(), key.end());
        if (f.size() < 3 || is_sliver(points, f, tol) || !seen.insert(std::move(key)).second) continue;
        kept.push_back(std::move(f));
    }
    if (kept.size() < faces.size())
        notes.push_back("dropped " + std::to_string(faces.size() - kept.size()) + " empty or repeated faces");
    if (const int joins = close_cracks(points, kept, tol); joins > 0)
        notes.push_back("joined edges that met part way at " + std::to_string(joins) + " places");

    tri_mesh out;
    out.points = std::move(points);
    for (const std::vector<int>& f : kept) {
        if (f.size() == 3) out.tris.push_back({f[0], f[1], f[2]});
        else if (area_normal(corners_of(out.points, f)).norm() > tol * tol) ear_clipper{out.points, f, 2 * tol}.clip(out.tris);
    }
    if (out.tris.empty()) throw std::runtime_error{"mesh: no face has any area"};
    orient(out, notes);
    return out;
}

}  // namespace chitos
