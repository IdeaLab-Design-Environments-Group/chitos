#ifndef CHITOS_SELECT_HPP
#define CHITOS_SELECT_HPP

#include <functional>
#include <optional>
#include <utility>
#include <vector>

#include "routing/board.hpp"
#include "routing/cables.hpp"
#include "routing/milp.hpp"

// One MILP picks every net's cables and the pogo connectors together.
namespace chitos {

struct offered_cable {
    cable_candidate cable;
    int net{};
};

// Per face and net, candidate cables between pads, and between them and the nearest pogo ends at each joint. They
// keep clear of cables already chosen where they can.
std::vector<offered_cable> offer_cables(const board& b, const std::vector<cable_candidate>& chosen = {});

// What an offered cable cannot be chosen with.
struct clash_table {
    std::vector<std::vector<int>> cables;      // per cable, other cables
    std::vector<std::vector<int>> connectors;  // per cable
    std::vector<std::vector<int>> blocked;     // per connector, cables
    std::vector<std::vector<int>> rivals;      // per connector, other connectors
};

// Two cables that touch on one side or have holes too close, and a cable that crosses a housing.
clash_table find_clashes(const board& b, const std::vector<offered_cable>& offered);

// Whether a cable gets in the way of housing c: a hole or an underside piece in it, or a piece over one of its tails
// that the cable does not end at.
bool fouls_housing(const board& b, const cable_candidate& x, const pogo_connector& c);

// Where cables can end on a face: the pads of nets that need wiring, and the tails of the connectors on offer.
std::vector<solder_point> solder_points(const board& b, int face);

// Where cables between them may go through the face.
std::vector<vec2> slots_on(const board& b, const face_sides& space, const std::vector<solder_point>& points);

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

// These offered cables and contacts as a complete routing.
selection complete_selection(const board& b, const std::vector<offered_cable>& offered, const std::vector<int>& picks,
                             const std::vector<std::pair<int, int>>& pogo_use, double cost);

struct select_options {
    std::vector<net_pin> lost;  // pins no cable can reach, left out
    double time_limit{300.0};   // s
    bool settle{};              // stop early at a routing that leaves pins out, for a new try with more cables
    selection start;            // a routing of the same cables to work from, or an empty one
    std::function<void(const selection&)> on_better;
    std::function<bool()> stop;  // asked all along; true ends the search with the best so far
};

// The best of a few quick tries from the start.
selection select_quickly(const board& b, const std::vector<offered_cable>& offered, const clash_table& clashes, const select_options& o);

// Binaries for cables, housings and pin contacts, a single-commodity flow per net from its first pin through
// cables and closed pogo contacts, joints in use that form trees over the tiles, pad and pin cable limits, and
// conflicts: two cables touching on one side or with holes too close, and a cable crossing a housing. A pin may
// be left out at a price above any routing, so there is always an answer. Cost wLen per mm, wHole per hole,
// wConnector per housing, wPogo per contact.
selection select_cables(const board& b, const std::vector<offered_cable>& offered, const clash_table& clashes, const select_options& o);

// Rebuilds b's graph from the chosen cables (pads, pogo ends, holes with through edges, one edge per
// straight piece) and returns each net's route over it.
std::vector<net_route> apply_selection(board& b, const selection& s);

}  // namespace chitos

#endif  // CHITOS_SELECT_HPP
