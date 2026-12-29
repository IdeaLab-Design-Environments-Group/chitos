#ifndef CHITOS_REACH_HPP
#define CHITOS_REACH_HPP

#include <string>
#include <vector>

#include "routing/select.hpp"

// What no choice of the offered cables and connectors can join, found before the solve.
namespace chitos {

struct reach_report {
    std::vector<net_pin> lost;          // pins cut off from most of their net
    std::vector<std::string> messages;  // why, naming parts, pads and tiles
};

reach_report check_reach(const board& b, const std::vector<offered_cable>& offered);

// "D1 pad 2" for a pin on a net.
std::string pin_label(const board& b, const net_pin& pin);

}  // namespace chitos

#endif  // CHITOS_REACH_HPP
