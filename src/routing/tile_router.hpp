#ifndef CHITOS_TILE_ROUTER_HPP
#define CHITOS_TILE_ROUTER_HPP

#include <functional>
#include <utility>
#include <vector>

#include "routing/select.hpp"

// A complete routing found tile by tile, for boards so full that hardly any choice of ready-made cables fits together.
namespace chitos {

struct tiled_routing {
    std::vector<offered_cable> cables;
    std::vector<std::pair<int, int>> pogo_use;  // (pogo pair, net)
    double cost{};  // of its cables, contacts and connectors
};

// Fixes which joints link the tiles, then a connector and its pins at each, and wires the tiles one by one between
// them. Leaves out the lost pins. Hands over the first routing it finds, if any, then cheaper ones.
void route_tile_by_tile(const board& b, const std::vector<net_pin>& lost, const std::function<bool()>& stop,
                        const std::function<void(const tiled_routing&)>& on_better);

}  // namespace chitos

#endif  // CHITOS_TILE_ROUTER_HPP
