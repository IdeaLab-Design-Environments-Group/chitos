#ifndef CHITOS_SELECT_HPP
#define CHITOS_SELECT_HPP

#include <functional>
#include <utility>
#include <vector>

#include "chitos/board.hpp"
#include "chitos/cables.hpp"
#include "chitos/milp.hpp"

// One MILP picks every net's cables and the pogo connectors together.
namespace chitos {

struct offered_cable {
    cable_candidate cable;
    int net{};
};

// Per face and net, candidate cables between pads, and between them and the nearest pogo ends at each joint.
std::vector<offered_cable> offer_cables(const board& b);

// A part's pin on a net, by the resource of its graph nodes.
struct net_pin {
    int net{};
    int pin{};
    bool operator==(const net_pin&) const = default;
};

struct selection {
    std::vector<cable_candidate> cables;  // chosen
    std::vector<int> cable_net;           // net index per chosen cable
    std::vector<int> connectors;          // chosen housings
    std::vector<std::pair<int, int>> pogo_use;  // (pogo pair, net) contacts in use
    std::vector<net_pin> skipped;         // pins there was no room or no time to route
    milp_status status{milp_status::error};
    double objective{};
    double gap{};
};

struct select_options {
    std::vector<net_pin> lost;  // pins no cable can reach, left out
    double time_limit{300.0};   // s
    std::function<void(const selection&)> on_better;
};

// Binaries for cables, housings and pin contacts, a single-commodity flow per net from its first pin through
// cables and closed pogo contacts, joints in use that form trees over the tiles, pad and pin cable limits, and conflicts: two nets' cables sharing a strip or
// holes too close, any two cables sharing a hole, and a cable crossing a housing. A pin may be left out at a price
// above any routing, so there is always an answer. Cost wLen per mm, wHole per hole,
// wCross per crossing of two nets on one side, wConnector per housing, wPogo per contact.
selection select_cables(const board& b, const std::vector<offered_cable>& offered, const select_options& o);

// Rebuilds b's graph from the chosen cables (pads, pogo ends, holes with through edges, one edge per
// straight piece) and returns each net's route over it.
std::vector<net_route> apply_selection(board& b, const selection& s);

}  // namespace chitos

#endif  // CHITOS_SELECT_HPP
