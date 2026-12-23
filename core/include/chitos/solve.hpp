#ifndef CHITOS_SOLVE_HPP
#define CHITOS_SOLVE_HPP

#include "chitos/board.hpp"
#include "chitos/verify.hpp"

#include <functional>
#include <optional>
#include <string>
#include <vector>

// From a board to verified routes in one call.
namespace chitos {

// Pogo ends must meet this close in the folded pose to conduct.
constexpr double pogo_close_tol = 1e-6;

struct route_stats {
    double seconds{};
    std::optional<double> gap;  // relative to the best bound, none without a routing
    double objective{};
    std::size_t pads_left{};  // out of the routing
    std::vector<std::string> notes;
};

struct solution {
    board b;
    std::vector<net_route> routes;  // same order as the board's terminals
    verification check;
    route_stats stats;
};

// Picks cables and connectors in one MILP, rebuilds the graph from them and verifies. If a net cannot be routed the
// solution holds what could be, and check.messages says which pads are left and why. As long as pads are left, it tries
// again with one pin less at the joints whose pins the design leaves open.
// on_better gets every better routing found on the way, the first at once: fewer pads left out, or as many at less cost.
solution solve(const board& b, const std::function<void(const solution&)>& on_better = {});

// Every check on a routed board: connectivity, shorts, holes and where the cables lie.
verification check_routes(const board& b, const std::vector<net_route>& routes);

// Edges of a kind used by a net's route.
int count_edges(const solution& s, int net, edge_kind kind);

// Connector housings used by any net, ascending.
std::vector<int> connectors_used(const solution& s);

}  // namespace chitos

#endif  // CHITOS_SOLVE_HPP
