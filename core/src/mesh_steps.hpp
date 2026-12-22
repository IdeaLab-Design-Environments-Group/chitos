#ifndef CHITOS_MESH_STEPS_HPP
#define CHITOS_MESH_STEPS_HPP

#include <vector>

#include "chitos/net.hpp"

// The steps behind make_tiles, each from one mesh form to the next.
namespace chitos {

struct side_ref {
    int tile{-1};  // -1 on an open side
    int side{-1};
};

// Planar polygon tiles in space, each side knowing the one it meets.
struct tile_mesh {
    std::vector<vec3> points;
    std::vector<std::vector<int>> corners;  // per tile, CCW seen from outside
    std::vector<std::vector<side_ref>> partners;

    int tiles() const { return static_cast<int>(corners.size()); }
};

// Newell's normal: length is twice the polygon's area.
vec3 area_normal(const std::vector<vec3>& points, const std::vector<int>& ring);

// Lays the tiles flat without overlap, on as few sheets as the search finds.
net lay_flat(const tile_mesh& m);

}  // namespace chitos

#endif  // CHITOS_MESH_STEPS_HPP
