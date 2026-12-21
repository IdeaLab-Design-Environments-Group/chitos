#ifndef CHITOS_MESH_HPP
#define CHITOS_MESH_HPP

#include <string>
#include <vector>

#include "chitos/net.hpp"

// Turns any surface mesh into rigid tiles laid flat.
namespace chitos {

struct mesh {
    std::vector<vec3> vertices;
    std::vector<std::vector<int>> faces;  // vertex indices, CCW seen from outside
};

struct tile_options {
    double longest_edge{70.0};  // mm, longest tile side after scaling
    int max_tiles{12};          // denser meshes are simplified down to this many tiles
};

struct tile_net {
    chitos::net net;
    std::vector<std::string> notes;  // what was changed on the way: welded, flipped, simplified, split
};

// Unfolds a clean mesh of planar polygon faces as given, no scaling.
net unfold(const mesh& m);

// Welds, orients, simplifies, merges coplanar faces into polygon tiles, scales and unfolds.
// Throws std::runtime_error if no usable surface is left.
tile_net make_tiles(const mesh& m, const tile_options& o);

}  // namespace chitos

#endif  // CHITOS_MESH_HPP
