#ifndef CHITOS_BOARD_HPP
#define CHITOS_BOARD_HPP

#include <string>
#include <vector>

#include "chitos/footprint.hpp"
#include "chitos/graph.hpp"
#include "chitos/net.hpp"
#include "chitos/params.hpp"
#include "chitos/pogo.hpp"

// Everything the cable selection starts from: net, pogo candidates, parts and their graph nodes.
namespace chitos {

inline const std::string pwr_net{"PWR"};
inline const std::string gnd_net{"GND"};

struct part_pad {
    std::string net;
    vec2 pos{vec2::Zero()};
    vec2 size{vec2::Zero()};  // along the part axis, across it
    bool round{};
};

enum class part_kind { led, battery };

struct part {
    std::string id;
    part_kind kind{part_kind::led};
    int face{};
    vec2 pos{vec2::Zero()};
    std::string footprint;
    vec2 axis{vec2::UnitX()};   // footprint x direction on the face
    vec2 body{vec2::Zero()};    // courtyard size along and across the axis
    std::vector<part_pad> pads;
    std::vector<int> pad_nodes;  // graph node per pad
};

struct hole_site {
    int face{};
    vec2 pos{vec2::Zero()};
    int top_node{};
    int bottom_node{};
};

struct board {
    chitos::params params;
    chitos::net net;
    std::vector<pogo_connector> connectors;
    std::vector<pogo_pair> pogos;
    std::vector<int> pogo_pin_nodes;
    std::vector<int> pogo_pad_nodes;
    std::vector<part> parts;
    std::vector<hole_site> holes;  // filled by apply_selection
    routing_graph graph;
    std::vector<terminal_set> terminals;  // PWR then GND, battery pad first in each
};

// One LED per face corner at params::ledInset towards it, battery at the root face's centroid,
// each sized and padded from its footprint.
std::vector<part> place_parts(const net& net, const params& p, const parts_library& lib);

// Net, pogo candidates and parts, with graph nodes for pads and pogo ends.
board build_board(const params& p, chitos::net net);

// The tetrahedron of edge params::L.
board build_board(const params& p);

// Where a pair's pin ends when folded, from the pin tile's pose and the riser built on it. standoff is the pin's
// length, housing face to pad.
vec3 pin_tip(const net& net, const pogo_pair& q, double standoff);

// Sets the folded position of every pin tip and pad node, each from its own tile's pose.
void place_contacts(board& b);

}  // namespace chitos

#endif  // CHITOS_BOARD_HPP
