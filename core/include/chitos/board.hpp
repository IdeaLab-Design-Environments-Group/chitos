#ifndef CHITOS_BOARD_HPP
#define CHITOS_BOARD_HPP

#include <optional>
#include <string>
#include <vector>

#include "chitos/design.hpp"
#include "chitos/footprint.hpp"
#include "chitos/graph.hpp"
#include "chitos/net.hpp"
#include "chitos/params.hpp"
#include "chitos/pogo.hpp"

// Everything the cable selection starts from: tiles, pogo candidates, parts and their graph nodes.
namespace chitos {

struct part_pad {
    std::string name;
    int net{-1};  // into board::terminals, -1 if not connected
    vec2 pos{vec2::Zero()};
    vec2 size{vec2::Zero()};  // along the part axis, across it
    vec2 out{vec2::Zero()};   // unit, the way out from the part; zero for a pad under it
    bool round{};
    bool leg{};    // through-hole
    bool wired{};  // needs a cable: its net joins it to another pin
    layer_side side{layer_side::top};  // side a cable is soldered from
};

struct part {
    std::string id;
    std::string footprint;
    int face{};
    vec2 pos{vec2::Zero()};
    vec2 axis{vec2::UnitX()};  // footprint x direction on the face
    vec2 size{vec2::Zero()};   // courtyard extent along and across the axis
    vec2 centre{vec2::Zero()};  // of that extent
    polygon courtyard;         // on the face, as the rest
    polygon body;
    std::optional<double> cell;  // radius of the coin cell it holds, centred on pos
    std::vector<part_pad> pads;
    std::vector<std::vector<int>> pad_nodes;  // graph nodes per pad, one for each of its landings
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
    std::vector<std::string> notes;  // from make_tiles
    std::vector<char> pins_open;     // per joint, whether the design leaves its connector's pins to the router
    std::vector<pogo_connector> connectors;
    std::vector<int> connector_blocker;  // the part standing where each connector would go, -1 if none
    std::vector<pogo_pair> pogos;
    std::vector<int> pogo_pin_nodes;
    std::vector<int> pogo_pad_nodes;
    std::vector<part> parts;
    std::vector<hole_site> holes;  // filled by apply_selection
    routing_graph graph;
    std::vector<terminal_set> terminals;  // the design's nets, each with its pads, a coin cell's first
};

// Makes the tiles and pogo candidates and places the parts. Pads of one name on one part are one pin, joined inside
// the part. Throws design_error if a part or pad cannot be where the design puts it.
board build_board(const design& d, const footprint_texts& footprints);

// The same board with one pin less in the connectors of every joint the design leaves open, down to 2. Nothing if
// that changes no joint.
std::optional<board> with_fewer_pins(const board& b);

// Where cables are soldered to a pad: its middle. A pad under the part takes one cable per hole through the tile, so it
// has a second landing if two such holes fit.
std::vector<vec2> pad_landings(const part& pt, const part_pad& pad, const params& p);

// The pad's outline on its face.
polygon pad_outline(const part& pt, const part_pad& pad);

// Where a pair's pin ends when folded, from the pin tile's pose and the riser built on it. reach is from the back
// of the male housing to the pad.
vec3 pin_tip(const net& net, const pogo_pair& q, double reach);

// Sets the folded position of every pin tip and pad node, each from its own tile's pose.
void place_contacts(board& b);

// "hinge 2" or "seam 1": joints are numbered from 1 within their kind.
std::string joint_label(const std::vector<joint>& joints, int j);

// Nets with pads on more than one tile, which connectors have to carry.
int crossing_nets(const std::vector<part>& parts);

// Distinct pins among a net's pads; a net with fewer than two needs no cable.
int pin_count(const board& b, const terminal_set& t);

}  // namespace chitos

#endif  // CHITOS_BOARD_HPP
