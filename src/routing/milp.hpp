#ifndef CHITOS_MILP_HPP
#define CHITOS_MILP_HPP

#include <functional>
#include <utility>
#include <vector>

// Minimising mixed-integer linear program, solved by HiGHS.
namespace chitos {

struct milp_row {
    std::vector<std::pair<int, double>> terms;  // variable, coefficient
    double lower{};
    double upper{};
};

struct milp_model {
    std::vector<double> cost;
    std::vector<double> lower;
    std::vector<double> upper;
    std::vector<char> integer;
    std::vector<milp_row> rows;

    int add_var(double c, double lo, double hi, bool is_integer);
    void add_row(std::vector<std::pair<int, double>> terms, double lo, double hi);
};

enum class milp_status { optimal, feasible, infeasible, error };  // feasible: time limit hit with an incumbent

struct milp_result {
    milp_status status{milp_status::error};
    std::vector<double> values;
    double objective{};
    double gap{};  // between incumbent and bound, relative to the incumbent
};

struct milp_options {
    double time_limit{300.0};  // s, wall time
    double rel_gap{1e-4};      // stop once the incumbent is this close to the bound
    std::function<void(const milp_result&)> on_better;  // called with each new incumbent
    std::function<bool(const milp_result&)> good_enough;  // whether to stop before the full search
    // Values that some solution has, asked for if the quick searches find none.
    std::function<std::vector<std::pair<int, double>>()> start;
    std::function<bool()> stop;  // asked all along; true ends the search with the best so far
    std::vector<std::vector<int>> parts;  // integer variables worth improving together, others at rest, from there
};

// Greedy cover of a conflict graph's edges (pairs i < j of 0..n-1) by cliques, so that one
// sum <= 1 row per clique replaces a row per edge.
std::vector<std::vector<int>> clique_cover(int n, const std::vector<std::pair<int, int>>& edges);

// Runs on one thread, so that the browser and the command line give the same answer.
milp_result solve_milp(const milp_model& m, const milp_options& o = {});

}  // namespace chitos

#endif  // CHITOS_MILP_HPP
