#ifndef CHITOS_SOLVE_HPP
#define CHITOS_SOLVE_HPP

#include "chitos/board.hpp"
#include "chitos/verify.hpp"

#include <vector>

// Steps 1 to 7 in one call.
namespace chitos {

// Pogo ends must meet this close in the folded pose to conduct.
constexpr double pogo_close_tol = 1e-6;

struct solution {
    board b;
    route_result routes;
    verification check;
};

// Builds the board, picks cables and connectors in one MILP, rebuilds the graph from them and verifies.
solution solve(const params& p, net n);

// The tetrahedron of edge params::L.
solution solve(const params& p);

// Edges of a kind used by a net's route.
int count_edges(const solution& s, int net, edge_kind kind);

// Connector housings used by any net, ascending.
std::vector<int> connectors_used(const solution& s);

}  // namespace chitos

#endif  // CHITOS_SOLVE_HPP
