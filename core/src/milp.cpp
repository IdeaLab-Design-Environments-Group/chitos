#include "chitos/milp.hpp"

#include <Highs.h>

#include <algorithm>
#include <array>
#include <chrono>
#include <cmath>
#include <functional>
#include <set>
#include <utility>

namespace chitos {

namespace {

bool load(Highs& h, const milp_model& m)
{
    const auto n = static_cast<HighsInt>(m.cost.size());
    if (n > 0) {
        std::vector<HighsVarType> kinds;
        kinds.reserve(m.integer.size());
        for (const char is_int : m.integer) kinds.push_back(is_int ? HighsVarType::kInteger : HighsVarType::kContinuous);
        if (h.addVars(n, m.lower.data(), m.upper.data()) == HighsStatus::kError) return false;
        if (h.changeColsCost(0, n - 1, m.cost.data()) == HighsStatus::kError) return false;
        if (h.changeColsIntegrality(0, n - 1, kinds.data()) == HighsStatus::kError) return false;
    }
    std::vector<double> lo;
    std::vector<double> hi;
    std::vector<HighsInt> starts;
    std::vector<HighsInt> index;
    std::vector<double> value;
    for (const milp_row& r : m.rows) {
        lo.push_back(r.lower);
        hi.push_back(r.upper);
        starts.push_back(static_cast<HighsInt>(index.size()));
        for (const auto& [var, coef] : r.terms) {
            index.push_back(var);
            value.push_back(coef);
        }
    }
    if (m.rows.empty()) return true;
    return h.addRows(static_cast<HighsInt>(m.rows.size()), lo.data(), hi.data(), static_cast<HighsInt>(index.size()),
                     starts.data(), index.data(), value.data()) != HighsStatus::kError;
}

milp_status status_of(const Highs& h)
{
    switch (h.getModelStatus()) {
    case HighsModelStatus::kOptimal:
    case HighsModelStatus::kModelEmpty: return milp_status::optimal;
    case HighsModelStatus::kInfeasible: return milp_status::infeasible;
    case HighsModelStatus::kTimeLimit:
        return h.getInfo().primal_solution_status == kSolutionStatusFeasible ? milp_status::feasible
                                                                             : milp_status::error;
    default: return milp_status::error;
    }
}

// Prices, as shares of the gap allowed, that a small search leaves variables out at.
constexpr std::array dear_shares{0.01, 0.3, 1.0};
constexpr HighsInt small_search = 200;  // nodes

class stopwatch {
public:
    double seconds() const { return std::chrono::duration<double>(std::chrono::steady_clock::now() - start_).count(); }

private:
    std::chrono::steady_clock::time_point start_{std::chrono::steady_clock::now()};
};

void configure(Highs& h, double time_limit)
{
    h.setOptionValue("output_flag", false);
    h.setOptionValue("log_to_console", false);
    h.setOptionValue("threads", 1);
    h.setOptionValue("time_limit", std::max(time_limit, 0.0));
    // it takes longer than the search on large models this tight
    h.setOptionValue("presolve", "off");
}

struct relaxation {
    milp_status status{milp_status::error};
    double bound{};
    std::vector<double> reduced_cost;
};

// The problem with fractions allowed.
relaxation relax(milp_model m, double time_limit)
{
    std::fill(m.integer.begin(), m.integer.end(), 0);
    Highs h;
    configure(h, time_limit);
    if (!load(h, m) || h.run() == HighsStatus::kError) return {};
    return {status_of(h), h.getInfo().objective_function_value, h.getSolution().col_dual};
}

// Holds the integers at the bound the relaxed problem has them at if leaving it costs more than `dear`.
milp_model without_dear(milp_model m, const relaxation& lp, double dear)
{
    for (std::size_t i = 0; i < m.cost.size(); ++i) {
        if (!m.integer[i]) continue;
        if (lp.reduced_cost[i] > dear) m.upper[i] = m.lower[i];
        else if (lp.reduced_cost[i] < -dear) m.lower[i] = m.upper[i];
    }
    return m;
}

// The same solution with its gap to another bound.
milp_result against(milp_result r, double bound)
{
    r.status = milp_status::feasible;
    r.gap = std::max(0.0, r.objective - bound) / std::max(std::abs(r.objective), 1e-9);
    return r;
}

struct search {
    double time_limit{};
    double rel_gap{};
    HighsInt nodes{kHighsIInf};
    bool presolve{};
    std::vector<double> start;  // a solution, or empty
    std::function<void(const milp_result&)> on_better;
};

milp_result run(const milp_model& m, const search& s)
{
    Highs h;
    configure(h, s.time_limit);
    h.setOptionValue("mip_heuristic_effort", 0.3);
    h.setOptionValue("mip_rel_gap", s.rel_gap);
    h.setOptionValue("mip_max_nodes", s.nodes);
    if (s.presolve) h.setOptionValue("presolve", "choose");
    milp_result out;
    if (!load(h, m)) return out;
    if (!s.start.empty()) {
        HighsSolution start;
        start.col_value = s.start;
        h.setSolution(start);
    }
    if (s.on_better) {
        h.setCallback([&](int, const std::string&, const HighsCallbackOutput* data, HighsCallbackInput*, void*) {
            s.on_better({milp_status::feasible, data->mip_solution, data->objective_function_value, data->mip_gap});
        });
        h.startCallback(kCallbackMipImprovingSolution);
    }
    if (h.run() == HighsStatus::kError) return out;
    out.status = status_of(h);
    if (h.getInfo().primal_solution_status == kSolutionStatusFeasible || h.getModelStatus() == HighsModelStatus::kModelEmpty) {
        out.values = h.getSolution().col_value;
        out.objective = h.getInfo().objective_function_value;
        out.gap = h.getInfo().mip_gap;
    }
    return out;
}

}  // namespace

int milp_model::add_var(double c, double lo, double hi, bool is_integer)
{
    cost.push_back(c);
    lower.push_back(lo);
    upper.push_back(hi);
    integer.push_back(is_integer ? 1 : 0);
    return static_cast<int>(cost.size()) - 1;
}

void milp_model::add_row(std::vector<std::pair<int, double>> terms, double lo, double hi)
{
    rows.push_back({std::move(terms), lo, hi});
}

std::vector<std::vector<int>> clique_cover(int n, const std::vector<std::pair<int, int>>& edges)
{
    std::vector<std::vector<int>> adj(static_cast<std::size_t>(n));
    for (const auto& [i, j] : edges) {
        adj[i].push_back(j);
        adj[j].push_back(i);
    }
    for (auto& a : adj) std::sort(a.begin(), a.end());
    const auto linked = [&](int a, int b) { return std::binary_search(adj[a].begin(), adj[a].end(), b); };
    std::set<std::pair<int, int>> covered;
    std::vector<std::vector<int>> out;
    for (int v = 0; v < n; ++v)
        for (const int u : adj[v]) {
            if (covered.count({std::min(u, v), std::max(u, v)})) continue;
            std::vector<int> clique{v, u};
            for (const int w : adj[v])
                if (w != u && std::all_of(clique.begin(), clique.end(), [&](int c) { return linked(c, w); }))
                    clique.push_back(w);
            for (std::size_t i = 0; i < clique.size(); ++i)
                for (std::size_t j = i + 1; j < clique.size(); ++j)
                    covered.insert({std::min(clique[i], clique[j]), std::max(clique[i], clique[j])});
            out.push_back(std::move(clique));
        }
    return out;
}

milp_result solve_milp(const milp_model& m, const milp_options& o)
{
    const stopwatch clock;
    const relaxation lp = relax(m, o.time_limit);
    if (lp.status == milp_status::infeasible) return {milp_status::infeasible, {}, 0, 0};
    milp_result best;
    if (lp.status == milp_status::optimal)
        for (const double share : dear_shares) {
            search small;
            small.time_limit = (o.time_limit - clock.seconds()) / 4;
            small.rel_gap = o.rel_gap;
            small.nodes = small_search;
            small.presolve = true;
            if (o.on_better) small.on_better = [&](const milp_result& r) { o.on_better(against(r, lp.bound)); };
            const milp_result r = run(without_dear(m, lp, share * o.rel_gap * std::abs(lp.bound)), small);
            if (r.values.empty()) continue;
            best = against(r, lp.bound);
            if (best.gap <= o.rel_gap) best.status = milp_status::optimal;
            break;
        }
    if (best.status == milp_status::optimal || (!best.values.empty() && o.good_enough && o.good_enough(best))) return best;
    search full;
    full.time_limit = o.time_limit - clock.seconds();
    full.rel_gap = o.rel_gap;
    full.start = best.values;
    if (o.on_better)
        full.on_better = [&](const milp_result& r) {
            if (best.values.empty() || r.objective < best.objective) o.on_better(r);
        };
    const milp_result r = run(m, full);
    return r.values.empty() && !best.values.empty() ? best : r;
}

}  // namespace chitos
