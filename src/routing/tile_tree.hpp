#ifndef CHITOS_TILE_TREE_HPP
#define CHITOS_TILE_TREE_HPP

#include <string>
#include <vector>

#include "routing/board.hpp"

namespace chitos {

// Each tile gets its nets from one other tile through one connector and passes them on. One line per connector in use
// that closes a loop, and per tile with pads of a net that no connectors join to the net's first tile.
std::vector<std::string> tile_tree_errors(const board& b, const std::vector<net_route>& routes);

}  // namespace chitos

#endif  // CHITOS_TILE_TREE_HPP
