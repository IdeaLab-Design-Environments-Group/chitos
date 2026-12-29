#ifndef CHITOS_PLANE_HPP
#define CHITOS_PLANE_HPP

#include <algorithm>

#include "geometry/net.hpp"

// Small sums on points of the flat pattern.
namespace chitos {

inline double cross2(const vec2& a, const vec2& b) { return a.x() * b.y() - a.y() * b.x(); }

inline vec3 lift(const vec2& p) { return {p.x(), p.y(), 0}; }

inline double segment_distance(const vec2& q, const vec2& a, const vec2& b)
{
    const vec2 d = b - a;
    const double t = d.squaredNorm() > 0 ? std::clamp((q - a).dot(d) / d.squaredNorm(), 0.0, 1.0) : 0.0;
    return (q - (a + t * d)).norm();
}

}  // namespace chitos

#endif  // CHITOS_PLANE_HPP
