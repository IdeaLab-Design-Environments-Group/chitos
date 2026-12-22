#ifndef CHITOS_PLACEMENT_HPP
#define CHITOS_PLACEMENT_HPP

#include <string>
#include <vector>

#include "chitos/board.hpp"

// Whether routed cables can be where they are: on their tile, off the parts, and clear of the connectors.
namespace chitos {

// One line per cable piece that leaves its tile or runs into a part.
std::vector<std::string> piece_errors(const board& b, const std::vector<net_route>& routes);

// A pad or leg is soldered, not drilled, and a part covers its courtyard: holes a cable passes through there.
std::vector<std::string> hole_errors(const board& b, const std::vector<net_route>& routes);

// A cable cannot be threaded through a pogo housing: per housing in use, holes under it, cable pieces on the
// underside running into it and pieces within a cable radius of a tail they do not end at. Also a housing in use
// where a part stands.
std::vector<std::string> housing_errors(const board& b, const std::vector<net_route>& routes);

// All of the above.
std::vector<std::string> placement_errors(const board& b, const std::vector<net_route>& routes);

// Whether an underside piece from s to e runs into housing c.
bool runs_into_housing(const pogo_connector& c, int face, const vec2& s, const vec2& e, const params& p);

double segment_distance(const vec2& q, const vec2& a, const vec2& b);

}  // namespace chitos

#endif  // CHITOS_PLACEMENT_HPP
