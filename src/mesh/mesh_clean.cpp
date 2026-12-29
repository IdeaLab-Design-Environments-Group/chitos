#include "mesh/mesh_steps.hpp"

#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <numeric>
#include <set>
#include <stdexcept>
#include <tuple>
#include <unordered_map>
#include <utility>

#include <Eigen/Geometry>

namespace chitos {

namespace {

constexpr double weld_tolerance = 1e-5;  // of the mesh's extent
constexpr double flat_volume = 1e-3;     // of area^1.5: less than this encloses nothing

using cell = std::array<std::int64_t, 3>;

struct cell_hash {
    std::size_t operator()(const cell& c) const
    {
        std::uint64_t h = 1469598103934665603ULL;
        for (const std::int64_t v : c) h = (h ^ static_cast<std::uint64_t>(v)) * 1099511628211ULL;
        return static_cast<std::size_t>(h ^ (h >> 32));
    }
};

// One side of a face, keyed by its two ends.
struct half_edge {
    int lo{};
    int hi{};
    int face{};
    int side{};
    bool forward{};  // runs lo to hi
};

template <typename Ring>
std::vector<half_edge> sorted_edges(const std::vector<Ring>& faces)
{
    std::vector<half_edge> out;
    for (int i = 0; i < static_cast<int>(faces.size()); ++i) {
        const int n = static_cast<int>(faces[i].size());
        for (int k = 0; k < n; ++k) {
            const int a = faces[i][k];
            const int b = faces[i][(k + 1) % n];
            out.push_back({std::min(a, b), std::max(a, b), i, k, a < b});
        }
    }
    std::sort(out.begin(), out.end(), [](const half_edge& x, const half_edge& y) {
        return std::tie(x.lo, x.hi, x.face, x.side) < std::tie(y.lo, y.hi, y.face, y.side);
    });
    return out;
}

// Calls visit(first, last) for each run of sides on one edge.
template <typename Visit>
void each_edge(const std::vector<half_edge>& edges, Visit visit)
{
    for (auto first = edges.begin(); first != edges.end();) {
        const auto last = std::find_if(first, edges.end(), [&](const half_edge& e) { return e.lo != first->lo || e.hi != first->hi; });
        visit(first, last);
        first = last;
    }
}

struct foot {
    double t{};         // along the segment, 0 to 1
    double distance{};
};

foot drop_foot(const vec3& p, const vec3& a, const vec3& b)
{
    const vec3 d = b - a;
    const double t = std::clamp((p - a).dot(d) / d.squaredNorm(), 0.0, 1.0);
    return {t, (p - a - t * d).norm()};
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
        rim.push_back(first->lo);
        rim.push_back(first->hi);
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
        const vec3 z = area_normal(points, ring_).normalized();
        const vec3 x = z.unitOrthogonal();
        for (const int v : ring_) flat_.emplace_back(x.dot(points[v] - points[ring_[0]]), z.cross(x).dot(points[v] - points[ring_[0]]));
        for (int i = 0; i < size(); ++i) quality_.push_back(quality(i));
    }

    void clip(std::vector<std::array<int, 3>>& out)
    {
        while (size() >= 3) {
            const int best = best_ear();
            if (quality_[best] <= 0) {
                // an ear blocked earlier may be free by now
                for (int i = 0; i < size(); ++i) quality_[i] = quality(i);
                if (quality_[best_ear()] > 0) continue;
                if (slack_ == 0) return;
                slack_ = 0;
                for (int i = 0; i < size(); ++i) quality_[i] = quality(i);
                if (quality_[best_ear()] > 0) continue;
                return;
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
        const bool minority = turned_area > area / 2;
        for (const int i : piece) {
            if (minority) turned[i] = 1 - turned[i];
            if (turned[i] == 0) continue;
            ++disagreeing;
            std::swap(m.tris[i][1], m.tris[i][2]);
            std::swap(links[i][0], links[i][2]);
        }
        if (enclosed_volume(m, piece) < -flat_volume * std::pow(area, 1.5)) {
            ++inside_out;
            for (const int i : piece) {
                std::swap(m.tris[i][1], m.tris[i][2]);
                std::swap(links[i][0], links[i][2]);
            }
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
    std::vector<int> owner(m.points.size(), -1);
    std::vector<int> vertex_of(3 * m.tris.size(), -1);
    for (int c = 0; c < 3 * count; ++c) {
        const int root = corners.root(c);
        int& v = m.tris[c / 3][c % 3];
        if (vertex_of[root] < 0) {
            if (owner[v] < 0) {
                owner[v] = root;
                vertex_of[root] = v;
            } else {
                vertex_of[root] = static_cast<int>(m.points.size());
                m.points.push_back(vec3{m.points[v]});
            }
        }
        v = vertex_of[root];
    }
}

}  // namespace

vec3 normal_of(const tri_mesh& m, const std::array<int, 3>& t)
{
    return (m.points[t[1]] - m.points[t[0]]).cross(m.points[t[2]] - m.points[t[0]]);
}

vec3 area_normal(const std::vector<vec3>& points, const std::vector<int>& ring)
{
    vec3 n = vec3::Zero();
    const vec3& o = points[ring[0]];
    for (std::size_t k = 1; k + 1 < ring.size(); ++k) n += (points[ring[k]] - o).cross(points[ring[k + 1]] - o);
    return n;
}

double extent_of(const std::vector<vec3>& points)
{
    vec3 lo = points.front();
    vec3 hi = lo;
    for (const vec3& p : points) {
        lo = lo.cwiseMin(p);
        hi = hi.cwiseMax(p);
    }
    return (hi - lo).norm();
}

std::vector<int> weld(const std::vector<vec3>& points, double tol)
{
    std::vector<int> out(points.size());
    std::iota(out.begin(), out.end(), 0);
    if (!(tol > 0)) return out;
    const double size = 8 * tol;  // cells wide enough that most points look into one only
    const auto cell_at = [&](const vec3& p) {
        cell c;
        for (int k = 0; k < 3; ++k) c[k] = static_cast<std::int64_t>(std::floor(p[k] / size));
        return c;
    };
    std::unordered_map<cell, std::vector<int>, cell_hash> kept;
    for (int i = 0; i < static_cast<int>(points.size()); ++i) {
        const cell lo = cell_at(points[i] - vec3::Constant(tol));
        const cell hi = cell_at(points[i] + vec3::Constant(tol));
        for (std::int64_t x = lo[0]; x <= hi[0]; ++x)
            for (std::int64_t y = lo[1]; y <= hi[1]; ++y)
                for (std::int64_t z = lo[2]; z <= hi[2]; ++z)
                    if (const auto it = kept.find({x, y, z}); it != kept.end())
                        for (const int j : it->second)
                            if ((points[j] - points[i]).norm() <= tol) out[i] = std::min(out[i], j);
        if (out[i] == i) kept[cell_at(points[i])].push_back(i);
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

std::vector<std::vector<int>> pieces_of(const tri_mesh& m)
{
    const tri_neighbours across = neighbours_of(m);
    std::vector<std::vector<int>> out;
    std::vector<bool> seen(m.tris.size(), false);
    for (int i = 0; i < static_cast<int>(m.tris.size()); ++i) {
        if (seen[i]) continue;
        std::vector<int> piece{i};
        seen[i] = true;
        for (std::size_t head = 0; head < piece.size(); ++head)
            for (const int j : across[piece[head]])
                if (j >= 0 && !seen[j]) {
                    seen[j] = true;
                    piece.push_back(j);
                }
        std::sort(piece.begin(), piece.end());
        out.push_back(std::move(piece));
    }
    return out;
}

double area_of(const tri_mesh& m, const std::vector<int>& tris)
{
    return std::accumulate(tris.begin(), tris.end(), 0.0, [&](double sum, int i) { return sum + normal_of(m, m.tris[i]).norm() / 2; });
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
        else if (area_normal(out.points, f).norm() > tol * tol) ear_clipper{out.points, f, 2 * tol}.clip(out.tris);
    }
    if (out.tris.empty()) throw std::runtime_error{"mesh: no face has any area"};
    orient(out, notes);
    std::vector<int> all(out.tris.size());
    std::iota(all.begin(), all.end(), 0);
    return subset(out, all);
}

}  // namespace chitos
