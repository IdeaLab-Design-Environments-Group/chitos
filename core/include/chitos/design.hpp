#ifndef CHITOS_DESIGN_HPP
#define CHITOS_DESIGN_HPP

#include <optional>
#include <stdexcept>
#include <string>
#include <vector>

#include <nlohmann/json_fwd.hpp>

#include "chitos/mesh.hpp"
#include "chitos/net.hpp"
#include "chitos/params.hpp"

// The router's input, as schema/design.schema.json describes it.
namespace chitos {

// A design that cannot be built, said the way the person who drew it can act on.
class design_error : public std::runtime_error {
public:
    using std::runtime_error::runtime_error;
};

constexpr int min_connector_pins = 2;
constexpr int max_connector_pins = 5;

struct design_part {
    std::string id;
    std::string footprint;
    int tile{};
    vec2 pos{vec2::Zero()};  // flat-net coordinates
    double rot{};            // degrees anticlockwise seen from the top side
};

// Every pad of the part with this name is on the net.
struct design_pad {
    std::string part;
    std::string pad;
    std::string net;
};

struct design {
    chitos::mesh mesh;
    tile_options tiles;
    std::vector<pattern_tile> pattern;  // the finished tiles; empty if the mesh is still to be unfolded
    std::vector<design_part> parts;
    std::vector<std::string> nets;
    std::vector<design_pad> pads;
    std::vector<std::optional<int>> joint_pins;  // empty or past the end: enough for the nets that cross
    chitos::params params;
};

// Throws design_error for a missing or mistyped field, a repeated id or a reference to nothing.
design parse_design(const nlohmann::json& j);

// The mesh and tile options alone: {mesh, longestEdge, maxTiles}.
mesh parse_mesh(const nlohmann::json& j);
tile_options parse_tile_options(const nlohmann::json& j);

// The pattern alone: {pattern}.
std::vector<pattern_tile> parse_pattern(const nlohmann::json& j);

}  // namespace chitos

#endif  // CHITOS_DESIGN_HPP
