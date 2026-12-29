#ifndef CHITOS_MESH_STEPS_HPP
#define CHITOS_MESH_STEPS_HPP

#include <array>
#include <string>
#include <vector>

#include "mesh/mesh.hpp"
#include "geometry/net.hpp"
#include "geometry/plane.hpp"

// The steps behind make_tiles, each from one mesh form to the next.
namespace chitos {

// Oriented triangles: at most two on an edge, one fan round each vertex.
struct tri_mesh {
    std::vector<vec3> points;
    std::vector<std::array<int, 3>> tris;  // CCW seen from outside
};

// Per triangle, the one across side k (corner k to k+1), or -1 on an open edge.
using tri_neighbours = std::vector<std::array<int, 3>>;

// Planar polygon tiles in space.
struct tile_mesh {
    std::vector<vec3> points;
    std::vector<std::vector<int>> corners;  // per tile, CCW seen from outside

    int tiles() const { return static_cast<int>(corners.size()); }
};

double extent_of(const std::vector<vec3>& points);  // bounding box diagonal

// For each point, the first one within tol of it (itself if none came before).
std::vector<int> weld(const std::vector<vec3>& points, double tol);

tri_neighbours neighbours_of(const tri_mesh& m);

// Length is twice the triangle's area.
vec3 normal_of(const tri_mesh& m, const std::array<int, 3>& t);

// Only the given triangles, unused points dropped.
tri_mesh subset(const tri_mesh& m, const std::vector<int>& tris);

// Welds, drops empty and repeated faces, closes cracks, triangulates, orients, and cuts where three or more
// faces share an edge. Throws std::runtime_error if nothing is left.
tri_mesh clean_surface(const mesh& m, std::vector<std::string>& notes);

struct merged_tiles {
    tile_mesh mesh;
    int cut_tiles{};  // flat areas that had to be cut to stay simple polygons
};

// Joins flat areas into one polygon each. A corner on a straight side stays only where a neighbour needs it.
// An area with a hole in it, or touching itself, is cut along straight joints between its corners.
merged_tiles merge_coplanar(const tri_mesh& m);

// Nudges corners until every tile is flat to rounding, so folded tiles meet without gaps.
void flatten(tile_mesh& m);

// Collapses edges, least change first, until merge_coplanar leaves at most max_tiles or nothing more can go.
// Open edges stay open and closed surfaces closed. Areas that are flat already collapse first, at no cost.
tri_mesh simplify(const tri_mesh& m, int max_tiles);

std::vector<vec3> corners_of(const std::vector<vec3>& points, const std::vector<int>& ring);

// Newell's normal: length is twice the polygon's area.
vec3 area_normal(const std::vector<vec3>& ring);

// Coordinates in the plane square to a normal.
struct plane_axes {
    vec3 x;
    vec3 y;

    explicit plane_axes(const vec3& normal);
    vec2 operator()(const vec3& p) const { return {x.dot(p), y.dot(p)}; }
};

struct foot {
    double t{};  // along the segment, 0 to 1
    double distance{};
};

foot drop_foot(const vec3& p, const vec3& a, const vec3& b);

// Whether a-b and c-d cross; touching is no crossing.
inline bool segments_cross(const vec2& a, const vec2& b, const vec2& c, const vec2& d)
{
    return cross2(b - a, c - a) * cross2(b - a, d - a) < 0 && cross2(d - c, a - c) * cross2(d - c, b - c) < 0;
}

}  // namespace chitos

#endif  // CHITOS_MESH_STEPS_HPP
