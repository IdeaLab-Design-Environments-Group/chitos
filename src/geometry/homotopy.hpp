#ifndef CHITOS_HOMOTOPY_HPP
#define CHITOS_HOMOTOPY_HPP

#include <vector>

#include "geometry/freespace.hpp"

// Homotopy classes of paths through a triangulated region, as triangle corridors.
namespace chitos {

// Up to k distinct simple triangle sequences from locate(a) to locate(b), shortest first. Consecutive
// triangles share an edge. Dual edge weight is the distance between consecutive portal midpoints, with a and b
// at the ends. Empty if either point lies outside the triangulation.
std::vector<std::vector<int>> corridors(const triangulation& t, const vec2& a, const vec2& b, int k);

}  // namespace chitos

#endif  // CHITOS_HOMOTOPY_HPP
