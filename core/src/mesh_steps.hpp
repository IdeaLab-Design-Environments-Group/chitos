#ifndef CHITOS_MESH_STEPS_HPP
#define CHITOS_MESH_STEPS_HPP

#include <array>
#include <string>
#include <vector>

#include "chitos/mesh.hpp"
#include "chitos/net.hpp"
#include "chitos/plane.hpp"

// The steps behind make_tiles, each from one mesh form to the next.
namespace chitos {

// Oriented triangles: at most two on an edge, one fan round each vertex.
struct tri_mesh {
    std::vector<vec3> points;
    std::vector<std::array<int, 3>> tris;  // CCW seen from outside
};

// Per triangle, the one across side k (corner k to k+1), or -1 on an open edge.
using tri_neighbours = std::vector<std::array<int, 3>>;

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

double extent_of(const std::vector<vec3>& points);  // bounding box diagonal

// For each point, the first one within tol of it (itself if none came before).
std::vector<int> weld(const std::vector<vec3>& points, double tol);

tri_neighbours neighbours_of(const tri_mesh& m);

// Triangle ids of each connected piece, in the order of their first triangle.
std::vector<std::vector<int>> pieces_of(const tri_mesh& m);

double area_of(const tri_mesh& m, const std::vector<int>& tris);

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

// Newell's normal: length is twice the polygon's area.
vec3 area_normal(const std::vector<vec3>& points, const std::vector<int>& ring);

double ring_area(const std::vector<vec2>& ring);  // positive if CCW

// Whether a corner comes within tol of another side, or two sides cross.
bool touches_itself(const std::vector<vec2>& ring, double tol);

// Whether two rings reach into one another by more than tol, both in units of the given length.
bool rings_overlap(const std::vector<vec2>& a, const std::vector<vec2>& b, double unit, double tol);

// Fills in the seams, hinges and fold order that the faces' sides and parents describe.
void list_joints(net& n);

// net_from_pattern without its checks.
net join_tiles(std::vector<pattern_tile> pattern);

// Lays the tiles flat without overlap, on as few sheets as the search finds.
net lay_flat(const tile_mesh& m);

}  // namespace chitos

#endif  // CHITOS_MESH_STEPS_HPP
