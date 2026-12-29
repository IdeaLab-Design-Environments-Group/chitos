#include "geometry/overlap.hpp"

#include "geometry/plane.hpp"

#include <algorithm>
#include <cmath>

namespace chitos {

namespace {

constexpr double parallel_angle = M_PI / 6;

// Whether two segments cross at a point inside both.
bool segments_cross(const vec2& a0, const vec2& a1, const vec2& b0, const vec2& b1)
{
    const vec2 da = a1 - a0;
    const vec2 db = b1 - b0;
    const double den = cross2(da, db);
    if (std::abs(den) < 1e-12) return false;
    const double t = cross2(b0 - a0, db) / den;
    const double u = cross2(b0 - a0, da) / den;
    constexpr double eps = 1e-9;
    return t > eps && t < 1 - eps && u > eps && u < 1 - eps;
}

// Length of a, its first and last cable width left out, lying within strip_touch_fraction cable
// widths of b while running within 30 deg of it. 0 for cables that cross.
double strip_overlap(const vec2& a0, const vec2& a1, const vec2& b0, const vec2& b1, double cable)
{
    const vec2 da = a1 - a0;
    const vec2 db = b1 - b0;
    const double len = da.norm();
    if (len <= 2 * cable || db.norm() <= 0) return 0;
    if (std::abs(da.normalized().dot(db.normalized())) < std::cos(parallel_angle)) return 0;
    const double inner = len - 2 * cable;
    const int samples = std::max(1, static_cast<int>(std::ceil(inner / (cable / 8))));
    const double ds = inner / samples;
    double close = 0;
    for (int i = 0; i < samples; ++i) {
        const vec2 q = a0 + da * ((cable + (i + 0.5) * ds) / len);
        if (segment_distance(q, b0, b1) < strip_touch_fraction * cable) close += ds;
    }
    return close;
}

// Whether the boxes around two segments are this far apart along x or y.
bool boxes_apart(const vec2& a0, const vec2& a1, const vec2& b0, const vec2& b1, double gap)
{
    for (const int axis : {0, 1}) {
        const auto [a_from, a_to] = std::minmax(a0[axis], a1[axis]);
        const auto [b_from, b_to] = std::minmax(b0[axis], b1[axis]);
        if (b_from - a_to >= gap || a_from - b_to >= gap) return true;
    }
    return false;
}

}  // namespace

bool same_strip(const vec2& a0, const vec2& a1, const vec2& b0, const vec2& b1, double cable)
{
    return strip_overlap(a0, a1, b0, b1, cable) > cable || strip_overlap(b0, b1, a0, a1, cable) > cable;
}

bool cables_clash(const vec2& a0, const vec2& a1, const vec2& b0, const vec2& b1, double cable)
{
    constexpr double rounding = 1e-6;
    if (boxes_apart(a0, a1, b0, b1, cable)) return false;
    for (const vec2& a : {a0, a1})
        for (const vec2& b : {b0, b1})
            if ((a - b).norm() < rounding) return same_strip(a0, a1, b0, b1, cable);
    if (segments_cross(a0, a1, b0, b1)) return true;
    return std::min({segment_distance(a0, b0, b1), segment_distance(a1, b0, b1), segment_distance(b0, a0, a1),
                     segment_distance(b1, a0, a1)}) < cable - rounding;
}

}  // namespace chitos
