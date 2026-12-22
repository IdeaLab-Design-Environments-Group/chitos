#include "mesh_steps.hpp"

#include <algorithm>
#include <array>
#include <cmath>
#include <functional>
#include <iterator>
#include <map>
#include <numeric>
#include <optional>
#include <utility>

#include <Eigen/Geometry>
#include <Eigen/SparseCholesky>
#include <Eigen/SparseCore>

#include "chitos/freespace.hpp"

namespace chitos {

namespace {

constexpr double plane_tolerance = 1e-4;  // of the mesh's extent: how far a tile's corners may lie off its plane, and
                                          // how near one another they may be
constexpr double touch_tolerance = 2e-5;  // of the extent: sides this near touch
constexpr double same_facing = 0.99;      // cosine between a triangle's normal and its tile's
constexpr double thin = 10;               // triangles lower than this many tolerances have no normal worth checking
constexpr int cut_angles = 12;            // directions tried when cutting through a hole

vec3 normal_of(const tri_mesh& m, int tri)
{
    const auto& t = m.tris[tri];
    return (m.points[t[1]] - m.points[t[0]]).cross(m.points[t[2]] - m.points[t[0]]);
}

struct patch {
    std::vector<int> tris;
    vec3 normal;
};

// Grows flat patches from the largest triangle left, each kept close to the plane of what it has so far.
std::vector<patch> flat_patches(const tri_mesh& m, const tri_neighbours& across, double tol)
{
    std::vector<vec3> normals;
    std::vector<vec3> middles;
    for (int i = 0; i < static_cast<int>(m.tris.size()); ++i) {
        const auto& t = m.tris[i];
        normals.push_back(normal_of(m, i));
        middles.push_back((m.points[t[0]] + m.points[t[1]] + m.points[t[2]]) / 3);
    }
    std::vector<int> order(m.tris.size());
    std::iota(order.begin(), order.end(), 0);
    std::stable_sort(order.begin(), order.end(), [&](int a, int b) { return normals[a].norm() > normals[b].norm() * (1 + 1e-9); });

    std::vector<patch> out;
    std::vector<bool> taken(m.tris.size(), false);
    for (const int seed : order) {
        if (taken[seed]) continue;
        taken[seed] = true;
        patch p{{seed}, normals[seed]};
        vec3 weighted = normals[seed].norm() * middles[seed];
        double weight = normals[seed].norm();
        for (std::size_t head = 0; head < p.tris.size(); ++head)
            for (const int j : across[p.tris[head]]) {
                if (j < 0 || taken[j]) continue;
                const vec3 n = p.normal.normalized();
                const vec3 middle = weighted / weight;
                double longest = 0;
                double off = 0;
                for (int k = 0; k < 3; ++k) {
                    const vec3& q = m.points[m.tris[j][k]];
                    off = std::max(off, std::abs(n.dot(q - middle)));
                    longest = std::max(longest, (m.points[m.tris[j][(k + 1) % 3]] - q).norm());
                }
                const double area = normals[j].norm();
                const bool sliver = area < tol * longest;  // its normal is noise
                const double least = area > thin * tol * longest ? same_facing : 0.0;
                if (off > tol || (!sliver && n.dot(normals[j]) <= least * area)) continue;
                taken[j] = true;
                p.tris.push_back(j);
                if (sliver) continue;
                p.normal += normals[j];
                weighted += area * middles[j];
                weight += area;
            }
        out.push_back(std::move(p));
    }
    return out;
}

// A stretch of outline with the same patch on each side; right is -1 along an open edge.
struct stretch {
    int from{};
    int to{};
    int left{};
    int right{};
};

// The mesh edges between patches, or between a patch and nothing.
std::vector<stretch> outline_steps(const tri_mesh& m, const tri_neighbours& across, const std::vector<int>& place,
                                   const std::vector<patch>& patches)
{
    std::vector<int> patch_of(m.tris.size());
    for (int i = 0; i < static_cast<int>(patches.size()); ++i)
        for (const int t : patches[i].tris) patch_of[t] = i;
    std::vector<stretch> steps;
    for (int i = 0; i < static_cast<int>(m.tris.size()); ++i)
        for (int k = 0; k < 3; ++k) {
            const int j = across[i][k];
            if (j >= 0 && (patch_of[j] == patch_of[i] || j < i)) continue;
            const int from = place[m.tris[i][k]];
            const int to = place[m.tris[i][(k + 1) % 3]];
            if (from != to) steps.push_back({from, to, patch_of[i], j < 0 ? -1 : patch_of[j]});
        }
    return steps;
}

// Outline steps from one mesh vertex to the next, straightened into as few stretches as the corners allow.
class outline {
public:
    outline(const std::vector<vec3>& points, std::vector<stretch> steps, double tol)
        : points_{points}, steps_{std::move(steps)}, tol_{tol}, at_(points.size())
    {
        for (int i = 0; i < static_cast<int>(steps_.size()); ++i) {
            at_[steps_[i].from].push_back(i);
            at_[steps_[i].to].push_back(i);
        }
    }

    std::vector<stretch> straightened() const
    {
        std::vector<stretch> out;
        std::vector<bool> used(steps_.size(), false);
        for (int v = 0; v < static_cast<int>(at_.size()); ++v)
            if (is_joint(v))
                for (const int s : at_[v])
                    if (!used[s]) straighten(trace(v, s, used), used_sides(v, s), out);
        // what is left are closed loops between two patches
        for (int s = 0; s < static_cast<int>(steps_.size()); ++s) {
            if (used[s]) continue;
            std::vector<int> loop = trace(steps_[s].from, s, used);
            loop.pop_back();
            std::rotate(loop.begin(), loop.begin() + sharpest(loop), loop.end());
            const auto far = std::max_element(loop.begin(), loop.end(), [&](int a, int b) {
                return (points_[a] - points_[loop[0]]).norm() < (points_[b] - points_[loop[0]]).norm();
            });
            std::vector<int> second{far, loop.end()};
            second.push_back(loop[0]);
            straighten({loop.begin(), far + 1}, {steps_[s].left, steps_[s].right}, out);
            straighten(second, {steps_[s].left, steps_[s].right}, out);
        }
        return out;
    }

private:
    int other_end(int step, int v) const { return steps_[step].from == v ? steps_[step].to : steps_[step].from; }

    // Patches left and right of the step when it is walked away from v.
    std::pair<int, int> used_sides(int v, int step) const
    {
        const stretch& s = steps_[step];
        return s.from == v ? std::pair{s.left, s.right} : std::pair{s.right, s.left};
    }

    // Whether the outline does more at v than pass through between the same two patches.
    bool is_joint(int v) const
    {
        if (at_[v].empty()) return false;
        if (at_[v].size() != 2 || other_end(at_[v][0], v) == other_end(at_[v][1], v)) return true;
        const auto [l, r] = used_sides(v, at_[v][0]);
        return used_sides(v, at_[v][1]) != std::pair{r, l};
    }

    std::vector<int> trace(int v, int step, std::vector<bool>& used) const
    {
        std::vector<int> path{v};
        const int first = v;
        for (;;) {
            used[step] = true;
            v = other_end(step, v);
            path.push_back(v);
            if (v == first || is_joint(v)) return path;
            step = at_[v][0] == step ? at_[v][1] : at_[v][0];
        }
    }

    std::ptrdiff_t sharpest(const std::vector<int>& loop) const
    {
        const std::size_t n = loop.size();
        std::size_t best = 0;
        double least = 2;
        for (std::size_t i = 0; i < n; ++i) {
            const vec3 in = (points_[loop[i]] - points_[loop[(i + n - 1) % n]]).normalized();
            const vec3 along = (points_[loop[(i + 1) % n]] - points_[loop[i]]).normalized();
            if (in.dot(along) < least - 1e-9) {
                least = in.dot(along);
                best = i;
            }
        }
        return static_cast<std::ptrdiff_t>(best);
    }

    // Douglas-Peucker: keeps the corner furthest from the chord until all lie within tolerance.
    void straighten(const std::vector<int>& path, std::pair<int, int> sides, std::vector<stretch>& out) const
    {
        std::vector<std::pair<std::size_t, std::size_t>> open{{0, path.size() - 1}};
        while (!open.empty()) {
            const auto [i, j] = open.back();
            open.pop_back();
            const vec3& a = points_[path[i]];
            const vec3 d = points_[path[j]] - a;
            std::size_t worst = i;
            double off = tol_;
            for (std::size_t k = i + 1; k < j; ++k) {
                const vec3 r = points_[path[k]] - a;
                const double t = d.squaredNorm() > 0 ? std::clamp(r.dot(d) / d.squaredNorm(), 0.0, 1.0) : 0.0;
                if (const double away = (r - t * d).norm(); away > off) {
                    off = away;
                    worst = k;
                }
            }
            if (worst == i) {
                out.push_back({path[i], path[j], sides.first, sides.second});
                continue;
            }
            open.emplace_back(worst, j);
            open.emplace_back(i, worst);
        }
    }

    const std::vector<vec3>& points_;
    std::vector<stretch> steps_;
    double tol_;
    std::vector<std::vector<int>> at_;  // steps meeting at each point
};

// One side of a tile: the stretch or cut it runs along.
struct ring_side {
    int from{};
    int to{};
    int line{};  // shared by the two tiles that meet along it
};

using ring = std::vector<ring_side>;

// Splits sides into closed rings; nullopt if they do not close up.
std::optional<std::vector<ring>> rings_from(const std::vector<ring_side>& sides)
{
    std::multimap<int, int> leaving;
    for (int i = 0; i < static_cast<int>(sides.size()); ++i) leaving.emplace(sides[i].from, i);
    std::vector<ring> out;
    while (!leaving.empty()) {
        ring r;
        const int start = leaving.begin()->first;
        int at = start;
        do {
            const auto it = leaving.find(at);
            if (it == leaving.end()) return std::nullopt;
            r.push_back(sides[it->second]);
            at = sides[it->second].to;
            leaving.erase(it);
        } while (at != start);
        out.push_back(std::move(r));
    }
    return out;
}

bool is_simple(const std::vector<ring>& rings)
{
    if (rings.size() != 1 || rings[0].size() < 3) return false;
    std::vector<int> corners;
    for (const ring_side& s : rings[0]) corners.push_back(s.from);
    std::sort(corners.begin(), corners.end());
    return std::adjacent_find(corners.begin(), corners.end()) == corners.end();
}

double cross2(const vec2& a, const vec2& b) { return a.x() * b.y() - a.y() * b.x(); }

double segment_distance(const vec2& p, const vec2& a, const vec2& b)
{
    const vec2 d = b - a;
    const double t = std::clamp((p - a).dot(d) / d.squaredNorm(), 0.0, 1.0);
    return (p - a - t * d).norm();
}

// Whether the sides stay apart but for the corners they share. Straightening a noisy outline can tangle it.
bool is_untangled(const std::vector<vec3>& points, const vec3& normal, const std::vector<ring_side>& sides, double tol)
{
    struct flat_side {
        vec2 a;
        vec2 b;
        int from;
        int to;
        double left;
        double right;
    };
    const vec3 z = normal.normalized();
    const vec3 x = z.unitOrthogonal();
    const vec3 y = z.cross(x);
    std::vector<flat_side> flat;
    for (const ring_side& s : sides) {
        const vec2 a{x.dot(points[s.from]), y.dot(points[s.from])};
        const vec2 b{x.dot(points[s.to]), y.dot(points[s.to])};
        if ((b - a).norm() <= tol) return false;
        flat.push_back({a, b, s.from, s.to, std::min(a.x(), b.x()) - tol, std::max(a.x(), b.x())});
    }
    std::sort(flat.begin(), flat.end(), [](const flat_side& s, const flat_side& t) { return s.left < t.left; });
    for (std::size_t i = 0; i < flat.size(); ++i)
        for (std::size_t j = i + 1; j < flat.size() && flat[j].left <= flat[i].right; ++j) {
            const flat_side& s = flat[i];
            const flat_side& t = flat[j];
            const auto shared = [](int v, const flat_side& o) { return v == o.from || v == o.to; };
            if (shared(s.from, t) && shared(s.to, t)) continue;
            if ((!shared(s.from, t) && segment_distance(s.a, t.a, t.b) <= tol) || (!shared(s.to, t) && segment_distance(s.b, t.a, t.b) <= tol) ||
                (!shared(t.from, s) && segment_distance(t.a, s.a, s.b) <= tol) || (!shared(t.to, s) && segment_distance(t.b, s.a, s.b) <= tol))
                return false;
            if (shared(s.from, t) || shared(s.to, t)) continue;
            if (cross2(s.b - s.a, t.a - s.a) * cross2(s.b - s.a, t.b - s.a) < 0 && cross2(t.b - t.a, s.a - t.a) * cross2(t.b - t.a, s.b - t.a) < 0)
                return false;
        }
    return true;
}

// Three corners far apart: the first, the one furthest from it, and the one furthest from the line through both.
std::array<int, 3> widest_corners(const std::vector<vec3>& points, const std::vector<int>& f)
{
    const vec3& o = points[f[0]];
    const auto furthest = [&](const auto& away) {
        return *std::max_element(f.begin(), f.end(), [&](int a, int b) { return away(points[a]) < away(points[b]); });
    };
    const int second = furthest([&](const vec3& p) { return (p - o).squaredNorm(); });
    const vec3 along = points[second] - o;
    return {f[0], second, furthest([&](const vec3& p) { return along.cross(p - o).squaredNorm(); })};
}

// Cuts a flat area with holes, or one that touches itself, into simple polygons between its own corners.
class area_cutter {
public:
    // `next_line` numbers the cuts.
    area_cutter(const std::vector<vec3>& points, const vec3& normal, const std::vector<ring>& rings, int& next_line)
        : next_line_{next_line}
    {
        const vec3 z = normal.normalized();
        const vec3 x = z.unitOrthogonal();
        const vec3 y = z.cross(x);
        std::map<std::pair<double, double>, int> place_at;
        region outline;
        for (const ring& r : rings) {
            polygon& p = outline.outer.emplace_back();
            for (const ring_side& s : r) {
                p.emplace_back(x.dot(points[s.from]), y.dot(points[s.from]));
                place_at[{p.back().x(), p.back().y()}] = s.from;
                lines_[{s.from, s.to}] = s.line;
            }
        }
        net_ = triangulate(outline);
        for (const vec2& p : net_.vertices) places_.push_back(place_at.at({p.x(), p.y()}));
    }

    std::vector<ring> cut()
    {
        std::vector<std::vector<int>> parts;
        std::vector<int> all(net_.triangles.size());
        std::iota(all.begin(), all.end(), 0);
        for (std::vector<int>& piece : connected(all, [](int) { return 0; })) cut_piece(std::move(piece), parts);
        join_again(parts);
        std::vector<ring> out;
        for (const std::vector<int>& part : parts) out.push_back(rings_of(part)->front());
        return out;
    }

private:
    bool in(const std::vector<int>& part, int tri) const { return tri >= 0 && std::binary_search(part.begin(), part.end(), tri); }

    std::optional<std::vector<ring>> rings_of(const std::vector<int>& part)
    {
        std::vector<ring_side> sides;
        for (const int i : part)
            for (int k = 0; k < 3; ++k) {
                if (in(part, net_.neighbours[i][k])) continue;
                const int a = places_[net_.triangles[i][k]];
                const int b = places_[net_.triangles[i][(k + 1) % 3]];
                sides.push_back({a, b, line_between(a, b)});
            }
        return rings_from(sides);
    }

    int line_between(int a, int b)
    {
        if (const auto it = lines_.find({a, b}); it != lines_.end()) return it->second;
        const auto [it, added] = cuts_.emplace(std::minmax(a, b), next_line_);
        if (added) ++next_line_;
        return it->second;
    }

    bool simple(const std::vector<int>& part)
    {
        const auto rings = rings_of(part);
        return rings && is_simple(*rings);
    }

    // Connected parts of the triangles that share a group.
    std::vector<std::vector<int>> connected(const std::vector<int>& part, const std::function<int(int)>& group) const
    {
        std::vector<std::vector<int>> out;
        std::vector<int> left = part;
        while (!left.empty()) {
            std::vector<int> piece{left.front()};
            left.erase(left.begin());
            for (std::size_t head = 0; head < piece.size(); ++head)
                for (const int j : net_.neighbours[piece[head]]) {
                    if (!in(left, j) || group(j) != group(piece[head])) continue;
                    left.erase(std::lower_bound(left.begin(), left.end(), j));
                    piece.push_back(j);
                }
            std::sort(piece.begin(), piece.end());
            out.push_back(std::move(piece));
        }
        return out;
    }

    double area(const std::vector<int>& part) const
    {
        double sum = 0;
        for (const int i : part) {
            const auto& t = net_.triangles[i];
            const vec2 u = net_.vertices[t[1]] - net_.vertices[t[0]];
            const vec2 v = net_.vertices[t[2]] - net_.vertices[t[0]];
            sum += (u.x() * v.y() - u.y() * v.x()) / 2;
        }
        return sum;
    }

    vec2 middle(int tri) const
    {
        const auto& t = net_.triangles[tri];
        return (net_.vertices[t[0]] + net_.vertices[t[1]] + net_.vertices[t[2]]) / 3;
    }

    // Middles of the holes, and the corners where the part touches itself.
    std::vector<vec2> trouble_spots(const std::vector<int>& part)
    {
        std::map<int, vec2> position;
        for (const int i : part)
            for (const int v : net_.triangles[i]) position[places_[v]] = net_.vertices[v];
        std::vector<vec2> spots;
        std::vector<double> widths;
        std::map<int, int> visits;
        const auto rings = rings_of(part);
        for (const ring& r : *rings) {
            vec2 sum = vec2::Zero();
            double width = 0;
            for (const ring_side& s : r) {
                sum += position[s.from];
                width = std::max(width, (position[s.from] - position[r[0].from]).norm());
                ++visits[s.from];
            }
            spots.push_back(sum / static_cast<double>(r.size()));
            widths.push_back(width);
        }
        spots.erase(spots.begin() + (std::max_element(widths.begin(), widths.end()) - widths.begin()));
        for (const auto& [place, count] : visits)
            if (count > 1) spots.push_back(position[place]);
        return spots;
    }

    // Splits along the straight line that leaves the least trouble, then the parts likewise.
    void cut_piece(std::vector<int> part, std::vector<std::vector<int>>& out)
    {
        if (simple(part)) {
            out.push_back(std::move(part));
            return;
        }
        const std::vector<vec2> spots = trouble_spots(part);
        std::vector<std::pair<vec2, vec2>> lines;
        for (const vec2& s : spots) {
            for (int k = 0; k < cut_angles; ++k) lines.emplace_back(s, vec2{std::cos(k * M_PI / cut_angles), std::sin(k * M_PI / cut_angles)});
            for (const vec2& t : spots)
                if ((t - s).norm() > 1e-9) lines.emplace_back(s, (t - s).normalized());
        }
        std::vector<std::vector<int>> best;
        std::pair<int, double> best_score;
        for (const auto& [p, d] : lines) {
            std::vector<std::vector<int>> pieces =
                connected(part, [&](int i) { return d.x() * (middle(i) - p).y() - d.y() * (middle(i) - p).x() > 0 ? 1 : 0; });
            if (pieces.size() < 2) continue;
            int parts = 0;
            double smallest = area(part);
            for (const std::vector<int>& piece : pieces) {
                parts += 1 + (simple(piece) ? 0 : static_cast<int>(trouble_spots(piece).size()));
                smallest = std::min(smallest, area(piece));
            }
            const std::pair<int, double> score{parts, -std::round(smallest / area(part) * 1e6)};
            if (best.empty() || score < best_score) {
                best = std::move(pieces);
                best_score = score;
            }
        }
        if (best.empty()) best = {{part.front()}, {part.begin() + 1, part.end()}};
        for (std::vector<int>& piece : best)
            for (std::vector<int>& p : connected(piece, [](int) { return 0; })) cut_piece(std::move(p), out);
    }

    // Undoes cuts that were not needed.
    void join_again(std::vector<std::vector<int>>& parts)
    {
        for (std::size_t i = 0; i < parts.size(); ++i)
            for (std::size_t j = i + 1; j < parts.size(); ++j) {
                std::vector<int> both;
                std::merge(parts[i].begin(), parts[i].end(), parts[j].begin(), parts[j].end(), std::back_inserter(both));
                if (connected(both, [](int) { return 0; }).size() > 1 || !simple(both)) continue;
                parts[i] = std::move(both);
                parts.erase(parts.begin() + static_cast<std::ptrdiff_t>(j));
                j = i;
            }
    }

    triangulation net_;
    std::vector<int> places_;  // mesh point of each triangulation vertex
    std::map<std::pair<int, int>, int> lines_;
    std::map<std::pair<int, int>, int> cuts_;
    int& next_line_;
};

}  // namespace

void flatten(tile_mesh& m)
{
    constexpr int rounds = 20;
    constexpr double damping = 1e-12;  // keeps constraints that repeat one another solvable
    const double close_enough = 1e-12 * extent_of(m.points);
    for (int round = 0; round < rounds; ++round) {
        // one row for each corner beyond the three that set the tile's plane: its height, and how that changes
        std::vector<Eigen::Triplet<double>> change;
        std::vector<double> height;
        for (const std::vector<int>& f : m.corners) {
            if (f.size() == 3) continue;
            const std::array<int, 3> base = widest_corners(m.points, f);
            const vec3 o = m.points[base[0]];
            const vec3 u = m.points[base[1]] - o;
            const vec3 v = m.points[base[2]] - o;
            const vec3 n = u.cross(v).normalized();
            for (const int c : f) {
                if (std::find(base.begin(), base.end(), c) != base.end()) continue;
                const vec3 r = m.points[c] - o;
                const double s = r.cross(v).dot(n) / u.cross(v).dot(n);
                const double t = u.cross(r).dot(n) / u.cross(v).dot(n);
                const int row = static_cast<int>(height.size());
                height.push_back(n.dot(r));
                for (const auto& [corner, share] : {std::pair{c, 1.0}, {base[0], s + t - 1}, {base[1], -s}, {base[2], -t}})
                    for (int k = 0; k < 3; ++k) change.emplace_back(row, 3 * corner + k, share * n[k]);
            }
        }
        const Eigen::Map<const Eigen::VectorXd> off{height.data(), static_cast<Eigen::Index>(height.size())};
        if (height.empty() || off.lpNorm<Eigen::Infinity>() <= close_enough) return;
        // Newton: the smallest move that takes every height to zero
        Eigen::SparseMatrix<double> j(off.size(), static_cast<Eigen::Index>(3 * m.points.size()));
        j.setFromTriplets(change.begin(), change.end());
        Eigen::SparseMatrix<double> normal = j * Eigen::SparseMatrix<double>{j.transpose()};
        for (Eigen::Index i = 0; i < off.size(); ++i) normal.coeffRef(i, i) += damping;
        const Eigen::VectorXd move = j.transpose() * Eigen::SimplicialLDLT<Eigen::SparseMatrix<double>>{normal}.solve(off);
        for (std::size_t v = 0; v < m.points.size(); ++v) m.points[v] -= move.segment<3>(static_cast<Eigen::Index>(3 * v));
    }
}

merged_tiles merge_coplanar(const tri_mesh& m)
{
    const double extent = extent_of(m.points);
    const double tol = plane_tolerance * extent;
    const double touch = touch_tolerance * extent;
    const tri_neighbours across = neighbours_of(m);
    const std::vector<int> place = weld(m.points, tol);
    std::vector<patch> patches = flat_patches(m, across, tol);
    std::vector<stretch> lines;
    std::vector<std::vector<ring_side>> sides;
    for (bool settled = false; !settled;) {
        lines = outline{m.points, outline_steps(m, across, place, patches), tol}.straightened();
        sides.assign(patches.size(), {});
        for (int i = 0; i < static_cast<int>(lines.size()); ++i) {
            const stretch& s = lines[i];
            if (s.left >= 0) sides[s.left].push_back({s.from, s.to, i});
            if (s.right >= 0) sides[s.right].push_back({s.to, s.from, i});
        }
        // a patch whose outline came out tangled goes back to its triangles
        settled = true;
        for (std::size_t i = 0, count = patches.size(); i < count; ++i) {
            if (patches[i].tris.size() == 1 || is_untangled(m.points, patches[i].normal, sides[i], touch)) continue;
            settled = false;
            const std::vector<int> tris = std::exchange(patches[i].tris, {patches[i].tris.front()});
            patches[i].normal = normal_of(m, tris.front());
            for (std::size_t k = 1; k < tris.size(); ++k) patches.push_back({{tris[k]}, normal_of(m, tris[k])});
        }
    }

    merged_tiles out;
    std::vector<ring> tiles;
    int next_line = static_cast<int>(lines.size());
    std::vector<int> stands_for(lines.size());
    std::iota(stands_for.begin(), stands_for.end(), 0);
    for (std::size_t i = 0; i < patches.size(); ++i) {
        auto rings = rings_from(sides[i]);
        if (!rings) continue;
        std::erase_if(*rings, [&](const ring& r) {
            if (r.size() != 2) return false;
            // straightened away to nothing: whatever lies on its two sides meets
            const auto [a, b] = std::minmax(stands_for[r[0].line], stands_for[r[1].line]);
            std::replace(stands_for.begin(), stands_for.end(), int{b}, int{a});
            return true;
        });
        if (rings->empty()) continue;
        if (!is_untangled(m.points, patches[i].normal, sides[i], touch)) continue;
        if (is_simple(*rings)) {
            tiles.push_back(rings->front());
            continue;
        }
        ++out.cut_tiles;
        for (ring& r : area_cutter{m.points, patches[i].normal, *rings, next_line}.cut()) tiles.push_back(std::move(r));
    }

    std::vector<std::vector<side_ref>> users(next_line);
    out.mesh.points = m.points;
    for (const ring& r : tiles) {
        std::vector<int>& corners = out.mesh.corners.emplace_back();
        for (const ring_side& s : r) {
            const int line = s.line < static_cast<int>(stands_for.size()) ? stands_for[s.line] : s.line;
            users[line].push_back({out.mesh.tiles() - 1, static_cast<int>(corners.size())});
            corners.push_back(s.from);
        }
        out.mesh.partners.emplace_back(corners.size());
    }
    for (const std::vector<side_ref>& u : users)
        if (u.size() == 2) {
            out.mesh.partners[u[0].tile][u[0].side] = u[1];
            out.mesh.partners[u[1].tile][u[1].side] = u[0];
        }
    return out;
}

}  // namespace chitos
