#ifndef CHITOS_PLACEMENT_HPP
#define CHITOS_PLACEMENT_HPP

#include <string>
#include <vector>

#include "routing/board.hpp"

// Whether routed cables can be where they are: on their tile, off the parts, and clear of the connectors.
namespace chitos {

// One line per cable piece that leaves its tile or runs into a part.
std::vector<std::string> piece_errors(const board& b, const std::vector<net_route>& routes);

// A pad or leg is soldered, not drilled, and a part covers its courtyard: holes a cable passes through there,
// or too close to the printed edge.
std::vector<std::string> hole_errors(const board& b, const std::vector<net_route>& routes);

// A cable cannot be threaded through a pogo housing: per housing in use, holes under it, cable pieces on the
// underside running into it and pieces within a cable radius of a tail they do not end at. Also a housing in use
// where a part stands.
std::vector<std::string> housing_errors(const board& b, const std::vector<net_route>& routes);

// Of the pieces, holes and housings.
std::vector<std::string> placement_errors(const board& b, const std::vector<net_route>& routes);

// Each tile gets its nets from one other tile through one connector and passes them on. One line per connector in use
// that closes a loop, and per tile with pads of a net that no connectors join to the net's first tile.
std::vector<std::string> tile_tree_errors(const board& b, const std::vector<net_route>& routes);

// Indices into board::connectors, ascending.
std::vector<int> connectors_used(const board& b, const std::vector<net_route>& routes);

// Whether an underside piece from s to e runs into housing c.
bool runs_into_housing(const pogo_connector& c, int face, const vec2& s, const vec2& e, const params& p);

}  // namespace chitos

#endif  // CHITOS_PLACEMENT_HPP
