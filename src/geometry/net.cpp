#include "geometry/net.hpp"

#include <cmath>

#include "geometry/plane.hpp"

namespace chitos {

namespace {

constexpr double still = 1e-4;  // rad; a hinge between tiles in one plane turns by rounding only

}  // namespace

vec3 face::to_folded(const vec2& p) const { return rotation * lift(p) + offset; }

vec2 face::side_point(int side, double t) const
{
    return (1 - t) * flat[side] + t * flat[(side + 1) % corners()];
}

double face::side_length(int side) const { return (flat[(side + 1) % corners()] - flat[side]).norm(); }

vec2 face::centroid() const
{
    vec2 sum = vec2::Zero();
    for (const vec2& p : flat) sum += p;
    return sum / corners();
}

bool net::in_subtree(int f, int top) const
{
    for (; f >= 0; f = faces[f].parent)
        if (f == top) return true;
    return false;
}

int net::closing_fold(int a, int b) const
{
    if (faces[a].sheet != faces[b].sheet) return -1;
    // the path's folds are its faces below the common ancestor; fold_order says which comes last
    const auto turns = [&](int f) { return std::abs(faces[f].fold_angle) > still; };
    int last = -1;
    for (const int f : fold_order)
        if (in_subtree(a, f) != in_subtree(b, f) && (last < 0 || turns(f) || !turns(last))) last = f;
    return last;
}

double ring_area(const std::vector<vec2>& ring)
{
    double sum = 0;
    for (std::size_t i = 0; i < ring.size(); ++i) sum += cross2(ring[i], ring[(i + 1) % ring.size()]) / 2;
    return sum;
}

}  // namespace chitos
