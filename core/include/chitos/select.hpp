#ifndef CHITOS_SELECT_HPP
#define CHITOS_SELECT_HPP

#include <functional>
#include <optional>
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

// Per face and net, candidate cables between pads, and between them and the nearest pogo ends at each joint. They
// keep clear of cables already chosen where they can.
std::vector<offered_cable> offer_cables(const board& b, const std::vector<cable_candidate>& chosen = {});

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
    std::vector<int> picks;               // the chosen cables' places among those offered
    milp_status status{milp_status::error};
    double objective{};
    std::optional<double> gap;  // none before there is a bound
};

// Whether there is a routing in it.
bool found(const selection& s);

struct select_options {
    std::vector<net_pin> lost;  // pins no cable can reach, left out
    double time_limit{300.0};   // s
    bool settle{};              // stop early at a routing that leaves pins out, for a new try with more cables
    selection start;            // a routing of the same cables to work from, or an empty one
    std::function<void(const selection&)> on_better;
    std::function<bool()> stop;  // asked all along; true ends the search with the best so far
};

// Binaries for cables, housings and pin contacts, a single-commodity flow per net from its first pin through
// cables and closed pogo contacts, joints in use that form trees over the tiles, pad and pin cable limits, and
// conflicts: two cables touching on one side or with holes too close, and a cable crossing a housing. A pin may
// be left out at a price above any routing, so there is always an answer. Cost wLen per mm, wHole per hole,
// wConnector per housing, wPogo per contact.
selection select_cables(const board& b, const std::vector<offered_cable>& offered, const select_options& o);

// Rebuilds b's graph from the chosen cables (pads, pogo ends, holes with through edges, one edge per
// straight piece) and returns each net's route over it.
std::vector<net_route> apply_selection(board& b, const selection& s);

}  // namespace chitos

#endif  // CHITOS_SELECT_HPP
