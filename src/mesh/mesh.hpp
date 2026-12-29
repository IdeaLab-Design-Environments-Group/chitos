#ifndef CHITOS_MESH_HPP
#define CHITOS_MESH_HPP

#include <string>
#include <vector>

#include "geometry/net.hpp"

// Turns any surface mesh into rigid tiles, and tiles laid flat into a net.
namespace chitos {

struct mesh {
    std::vector<vec3> vertices;
    std::vector<std::vector<int>> faces;  // vertex indices, CCW seen from outside
};

struct tile_options {
    double longest_edge{70.0};  // mm, longest tile side after scaling
    int max_tiles{12};          // denser meshes are simplified down to this many tiles
};

// One tile: the same corners laid flat and folded, mm.
struct pattern_tile {
    std::vector<vec2> flat;  // simple polygon, CCW seen from the top side
    std::vector<vec3> folded;
};

// A flat polygon in its own plane: corner 0 at the origin, side 0 along x, its outside up.
pattern_tile in_plane(std::vector<vec3> corners);

struct tile_surface {
    std::vector<pattern_tile> tiles;  // each in its own plane, not yet laid out beside one another
    std::vector<std::string> notes;   // what was changed on the way: welded, flipped, simplified
};

// Welds, orients, simplifies, merges coplanar faces into polygon tiles and scales.
// Throws std::runtime_error if no usable surface is left.
tile_surface make_tiles(const mesh& m, const tile_options& o);

// Joins tiles that are laid out, tile i as faces[i]. Sides that lie together both flat and folded
// are hinges, those that do so only folded are seams, and any other side is boundary, as are sides that crowd on one
// edge with nothing to tell which belong together. Each sheet hangs from its first tile; a hinge that would close
// a ring of tiles becomes a seam. Throws
// std::runtime_error naming a tile that is not a flat, unstretched, unmirrored copy of its outline.
net net_from_pattern(const std::vector<pattern_tile>& pattern);

}  // namespace chitos

#endif  // CHITOS_MESH_HPP
