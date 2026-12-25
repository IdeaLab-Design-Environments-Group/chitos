#ifndef CHITOS_GREEDY_HPP
#define CHITOS_GREEDY_HPP

#include <utility>
#include <vector>

#include "chitos/select.hpp"

// A routing within moments, built pin by pin: something to show at once, and a start for the full search.
namespace chitos {

// What an offered cable cannot be chosen with.
struct clash_table {
    std::vector<std::vector<int>> cables;      // per cable, other cables
    std::vector<std::vector<int>> connectors;  // per cable
    std::vector<std::vector<int>> blocked;     // per connector, cables
    std::vector<std::vector<int>> rivals;      // per connector, other connectors
};

// Two cables that touch on one side or have holes too close, and a cable that crosses a housing.
clash_table find_clashes(const board& b, const std::vector<offered_cable>& offered);

struct greedy_routing {
    std::vector<int> cables;                    // into the offered ones
    std::vector<std::pair<int, int>> pogo_use;  // (pogo pair, net)
    std::vector<net_pin> skipped;
    double cost{};  // of its cables, contacts and connectors
};

// Each run starts at `from` (empty for none), and a last one at the best so far. The same input gives the same routing.
greedy_routing route_greedily(const board& b, const std::vector<offered_cable>& offered, const clash_table& clashes,
                              const std::vector<net_pin>& lost, int runs, const greedy_routing& from = {});

}  // namespace chitos

#endif  // CHITOS_GREEDY_HPP
