#include "mesh/mesh_steps.hpp"

#include <algorithm>
#include <array>
#include <cmath>
#include <functional>
#include <iterator>
#include <limits>
#include <numeric>
#include <optional>
#include <queue>
#include <tuple>
#include <utility>

#include <Eigen/Cholesky>
#include <Eigen/Geometry>

namespace chitos {

namespace {

constexpr double free_error = 1e-5;  // of the extent: moves this small change nothing worth counting
constexpr double rim_weight = 100;   // of open edges against faces
constexpr double pull = 1e-6;        // towards the edge's middle, where the planes leave a direction free

// What a collapse may do to the triangles around it.
struct limits {
    double turn;     // least cosine between a triangle's normal before and after
    double quality;  // least height over longest side
};
constexpr std::array<limits, 3> stages{limits{0.5, 0.1}, limits{0.05, 0.02}, limits{0.0, 1e-3}};

// Sum of area-weighted squared distances to planes.
struct quadric {
    Eigen::Matrix3d a{Eigen::Matrix3d::Zero()};
    vec3 b{vec3::Zero()};
    double c{};

    void add_plane(const vec3& n, const vec3& p, double weight)
    {
        const double d = -n.dot(p);
        a += weight * n * n.transpose();
        b += weight * d * n;
        c += weight * d * d;
    }
    quadric operator+(const quadric& o) const { return {a + o.a, b + o.b, c + o.c}; }
    double error(const vec3& p) const { return std::max(0.0, p.dot(a * p) + 2 * b.dot(p) + c); }
};

struct collapse {
    double error{};
    double length{};
    int u{};
    int v{};
    int age{};  // stale once either end has moved since
    vec3 to{vec3::Zero()};

    bool operator>(const collapse& o) const { return std::tie(error, length, u, v, age) > std::tie(o.error, o.length, o.u, o.v, o.age); }
};

class simplifier {
public:
    simplifier(const tri_mesh& m, int max_tiles) : max_tiles_{max_tiles}, middle_{vec3::Zero()}, m_{m}
    {
        // near the origin and about unit size, so the quadrics keep their digits
        for (const vec3& p : m_.points) middle_ += p / static_cast<double>(m_.points.size());
        scale_ = extent_of(m_.points);
        for (vec3& p : m_.points) p = (p - middle_) / scale_;

        around_.resize(m_.points.size());
        moved_.assign(m_.points.size(), 0);
        quadrics_.resize(m_.points.size());
        alive_.assign(m_.tris.size(), true);
        const tri_neighbours across = neighbours_of(m_);
        for (int i = 0; i < static_cast<int>(m_.tris.size()); ++i) {
            const auto& t = m_.tris[i];
            const vec3 n = normal(t);
            quadric q;
            q.add_plane(n.normalized(), m_.points[t[0]], n.norm() / 2);
            for (int k = 0; k < 3; ++k) {
                around_[t[k]].push_back(i);
                quadrics_[t[k]] = quadrics_[t[k]] + q;
                if (across[i][k] >= 0) continue;
                const vec3 edge = m_.points[t[(k + 1) % 3]] - m_.points[t[k]];
                quadric rim;
                rim.add_plane(edge.cross(n).normalized(), m_.points[t[k]], rim_weight * edge.squaredNorm());
                for (const int v : {t[k], t[(k + 1) % 3]}) quadrics_[v] = quadrics_[v] + rim;
            }
            area_ += n.norm() / 2;
        }
    }

    tri_mesh run()
    {
        for (const limits& stage : stages) {
            fill_queue();
            if (collapse_while_needed(stage)) break;
        }
        for (vec3& p : best_.points) p = p * scale_ + middle_;
        return std::move(best_);
    }

private:
    vec3 normal(const std::array<int, 3>& t) const
    {
        return (m_.points[t[1]] - m_.points[t[0]]).cross(m_.points[t[2]] - m_.points[t[0]]);
    }

    tri_mesh compact() const
    {
        std::vector<int> kept;
        for (int i = 0; i < static_cast<int>(alive_.size()); ++i)
            if (alive_[i]) kept.push_back(i);
        return subset(m_, kept);
    }

    std::vector<int> neighbours(int v) const
    {
        std::vector<int> out;
        for (const int t : around_[v])
            for (const int w : m_.tris[t])
                if (w != v) out.push_back(w);
        std::sort(out.begin(), out.end());
        out.erase(std::unique(out.begin(), out.end()), out.end());
        return out;
    }

    void push(int u, int v)
    {
        if (u > v) std::swap(u, v);
        const quadric q = quadrics_[u] + quadrics_[v];
        const vec3& a = m_.points[u];
        const vec3& b = m_.points[v];
        const vec3 half = (a + b) / 2;
        const double hold = pull * q.a.trace();
        const vec3 best = (q.a + hold * Eigen::Matrix3d::Identity()).ldlt().solve(hold * half - q.b);
        const double free = free_error * free_error * area_;
        // an end that is as good as any keeps the shape's own corners
        collapse c{q.error(a), (b - a).norm(), u, v, moved_[u] + moved_[v], a};
        for (const vec3& p : {b, best, half}) {
            if (!p.allFinite() || (p - half).norm() > 2 * c.length) continue;
            if (const double e = q.error(p); e + free < c.error) {
                c.error = e;
                c.to = p;
            }
        }
        if (c.error < free) c.error = 0;
        queue_.push(c);
    }

    void fill_queue()
    {
        queue_ = {};
        for (int v = 0; v < static_cast<int>(around_.size()); ++v)
            for (const int w : neighbours(v))
                if (v < w) push(v, w);
    }

    // Whether the surface stays a surface when u and v become one: they share only the edge's own neighbours.
    bool keeps_surface(int u, int v) const
    {
        std::vector<int> opposite;
        for (const int t : around_[u])
            if (has(t, v)) opposite.push_back(third(t, u, v));
        const std::vector<int> nu = neighbours(u);
        const std::vector<int> nv = neighbours(v);
        std::vector<int> shared;
        std::set_intersection(nu.begin(), nu.end(), nv.begin(), nv.end(), std::back_inserter(shared));
        if (shared.size() != opposite.size()) return false;
        const bool open_edge = opposite.size() == 1;
        if (!open_edge && on_rim(u) && on_rim(v)) return false;
        if (open_edge) return !(open_side(u, opposite[0]) && open_side(v, opposite[0]));
        const auto joined = [&](int w) {
            return std::any_of(around_[w].begin(), around_[w].end(), [&](int t) { return has(t, opposite[0]) && has(t, opposite[1]); });
        };
        return !(joined(u) && joined(v));
    }

    bool has(int t, int v) const { return std::find(m_.tris[t].begin(), m_.tris[t].end(), v) != m_.tris[t].end(); }

    int third(int t, int u, int v) const
    {
        for (const int w : m_.tris[t])
            if (w != u && w != v) return w;
        return -1;
    }

    bool open_side(int u, int w) const
    {
        return std::count_if(around_[u].begin(), around_[u].end(), [&](int t) { return has(t, w); }) == 1;
    }

    bool on_rim(int u) const
    {
        const std::vector<int> n = neighbours(u);
        return std::any_of(n.begin(), n.end(), [&](int w) { return open_side(u, w); });
    }

    double quality(const std::array<int, 3>& t, double twice_area) const
    {
        double longest = 0;
        for (int k = 0; k < 3; ++k) longest = std::max(longest, (m_.points[t[(k + 1) % 3]] - m_.points[t[k]]).squaredNorm());
        return longest > 0 ? twice_area / longest : 0;
    }

    // No triangle around the edge turns over or becomes a sliver, unless it was worse before.
    bool keeps_shape(const collapse& c, const limits& stage)
    {
        double worst_before = stage.quality;
        std::vector<std::pair<int, vec3>> before;
        for (const int v : {c.u, c.v})
            for (const int t : around_[v]) {
                const vec3 n = normal(m_.tris[t]);
                worst_before = std::min(worst_before, quality(m_.tris[t], n.norm()));
                if (!has(t, c.u) || !has(t, c.v)) before.emplace_back(t, n);
            }
        const vec3 pu = std::exchange(m_.points[c.u], c.to);
        const vec3 pv = std::exchange(m_.points[c.v], c.to);
        const bool ok = std::all_of(before.begin(), before.end(), [&](const auto& b) {
            const vec3 n = normal(m_.tris[b.first]);
            return n.dot(b.second) > stage.turn * n.norm() * b.second.norm() && quality(m_.tris[b.first], n.norm()) >= worst_before;
        });
        m_.points[c.u] = pu;
        m_.points[c.v] = pv;
        return ok;
    }

    void apply(const collapse& c)
    {
        m_.points[c.u] = c.to;
        quadrics_[c.u] = quadrics_[c.u] + quadrics_[c.v];
        for (const int t : around_[c.v]) {
            if (has(t, c.u)) {
                alive_[t] = false;
                for (const int w : m_.tris[t])
                    if (w != c.v) std::erase(around_[w], t);
                continue;
            }
            std::replace(m_.tris[t].begin(), m_.tris[t].end(), c.v, c.u);
            around_[c.u].push_back(t);
        }
        around_[c.v].clear();
        ++moved_[c.u];
        moved_[c.v] = -1;
        for (const int w : neighbours(c.u)) push(c.u, w);
    }

    // Counts the merged tiles, remembering the surface that had fewest.
    int count_tiles()
    {
        tri_mesh now = compact();
        const int tiles = merge_coplanar(now).mesh.tiles();
        if (tiles < fewest_) {
            fewest_ = tiles;
            best_ = std::move(now);
        }
        return tiles;
    }

    // Whether the merged tiles are few enough; false when no collapse is left to try.
    bool collapse_while_needed(const limits& stage)
    {
        int skip = 0;  // collapses until the tiles are worth counting again
        while (!queue_.empty()) {
            const collapse c = queue_.top();
            queue_.pop();
            if (moved_[c.u] < 0 || moved_[c.v] < 0 || moved_[c.u] + moved_[c.v] != c.age) continue;
            if (c.error > 0 && skip-- <= 0) {
                const int tiles = count_tiles();
                if (tiles <= max_tiles_) return true;
                skip = (tiles - max_tiles_) / 4;
            }
            if (keeps_surface(c.u, c.v) && keeps_shape(c, stage)) apply(c);
        }
        return count_tiles() <= max_tiles_;
    }

    int max_tiles_;
    vec3 middle_;
    double scale_{};
    double area_{};
    tri_mesh m_;
    std::vector<std::vector<int>> around_;  // triangles at each vertex
    std::vector<int> moved_;                // times each vertex moved, -1 once gone
    std::vector<quadric> quadrics_;
    std::vector<bool> alive_;
    int fewest_{std::numeric_limits<int>::max()};
    tri_mesh best_;  // the surface with the fewest tiles so far
    std::priority_queue<collapse, std::vector<collapse>, std::greater<>> queue_;
};

}  // namespace

tri_mesh simplify(const tri_mesh& m, int max_tiles) { return simplifier{m, max_tiles}.run(); }

}  // namespace chitos
