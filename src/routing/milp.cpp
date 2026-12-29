#include "routing/milp.hpp"
#include "base/stopwatch.hpp"

#include <Highs.h>

#include <algorithm>
#include <bit>
#include <cmath>
#include <cstdint>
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
    case HighsModelStatus::kInterrupt:
        return h.getInfo().primal_solution_status == kSolutionStatusFeasible ? milp_status::feasible
                                                                             : milp_status::error;
    default: return milp_status::error;
    }
}

constexpr std::size_t most_open = 700;           // variables a search nearby may change against the relaxed problem
constexpr std::int64_t most_work = 20'000'000;   // of a search nearby: rows times iterations of the simplex method

void configure(Highs& h, double time_limit)
{
    h.setOptionValue("output_flag", false);
    h.setOptionValue("threads", 1);
    h.setOptionValue("time_limit", std::max(time_limit, 0.0));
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
    // it takes longer than the search on large models this tight
    h.setOptionValue("presolve", "off");
    if (!load(h, m) || h.run() == HighsStatus::kError) return {};
    return {status_of(h), h.getInfo().objective_function_value, h.getSolution().col_dual};
}

// Holds the start's variables where the relaxed problem agrees with them, less the `most_open` cheapest to change.
milp_model near_start(milp_model m, const std::vector<std::pair<int, double>>& start, const std::vector<double>& reduced_cost)
{
    if (start.size() <= most_open) return m;
    std::vector<double> prices;
    for (const auto& [v, _] : start) prices.push_back(std::abs(reduced_cost[v]));
    std::nth_element(prices.begin(), prices.begin() + most_open, prices.end());
    const double dear = prices[most_open];
    for (const auto& [v, value] : start) {
        if (reduced_cost[v] > dear && value == m.lower[v]) m.upper[v] = value;
        if (reduced_cost[v] < -dear && value == m.upper[v]) m.lower[v] = value;
    }
    return m;
}

milp_result run(const milp_model& m, const milp_options& o, double time_limit)
{
    Highs h;
    configure(h, time_limit);
    h.setOptionValue("mip_heuristic_effort", 0.3);
    h.setOptionValue("mip_rel_gap", o.rel_gap);
    // they run for minutes on crowded tiles and never look at the clock
    h.setOptionValue("presolve_rule_off", HighsInt{1} << kPresolveRuleEnumeration | HighsInt{1} << kPresolveRuleProbing);
    // nor does this
    h.setOptionValue("mip_find_analytic_centre", false);
    milp_result out;
    if (!load(h, m)) return out;
    if (!o.start.empty()) {
        std::vector<HighsInt> index;
        std::vector<double> value;
        for (const auto& [v, x] : o.start) {
            index.push_back(v);
            value.push_back(x);
        }
        h.setSolution(static_cast<HighsInt>(index.size()), index.data(), value.data());
    }
    const auto rows = static_cast<std::int64_t>(m.rows.size());
    h.setCallback([&](int kind, const std::string&, const HighsCallbackOutput* data, HighsCallbackInput* reply, void*) {
        if (kind == kCallbackMipInterrupt)
            reply->user_interrupt = (o.nearby && data->mip_total_lp_iterations * rows > most_work) || (o.stop && o.stop());
        else if (o.on_better)
            o.on_better({milp_status::feasible, data->mip_solution, data->objective_function_value, data->mip_gap});
    });
    h.startCallback(kCallbackMipImprovingSolution);
    h.startCallback(kCallbackMipInterrupt);
    if (h.run() == HighsStatus::kError) return out;
    out.status = status_of(h);
    if (h.getInfo().primal_solution_status == kSolutionStatusFeasible || h.getModelStatus() == HighsModelStatus::kModelEmpty) {
        out.values = h.getSolution().col_value;
        out.objective = h.getInfo().objective_function_value;
        out.gap = h.getInfo().mip_gap;
    }
    return out;
}

milp_result search_nearby(const milp_model& m, milp_options o)
{
    const stopwatch clock;
    const relaxation lp = relax(m, o.time_limit);
    if (lp.status == milp_status::infeasible) return {milp_status::infeasible, {}, 0, 0};
    if (lp.status != milp_status::optimal) return {};
    // what the search proves holds only near the start
    const auto against_bound = [&bound = lp.bound, gap = o.rel_gap](milp_result r) {
        if (r.values.empty()) return milp_result{};
        r.gap = std::max(0.0, r.objective - bound) / std::max(std::abs(r.objective), 1e-9);
        r.status = r.gap <= gap ? milp_status::optimal : milp_status::feasible;
        return r;
    };
    if (o.on_better) o.on_better = [&against_bound, report = o.on_better](const milp_result& r) { report(against_bound(r)); };
    return against_bound(run(near_start(m, o.start, lp.reduced_cost), o, o.time_limit - clock.seconds()));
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
    using bits = std::vector<std::uint64_t>;
    constexpr int word = 64;
    const std::size_t words = static_cast<std::size_t>(n + word - 1) / word;
    const auto add = [](bits& set, int v) { set[v / word] |= std::uint64_t{1} << (v % word); };
    std::vector<bits> linked(n, bits(words));
    std::vector<bits> covered = linked;
    for (const auto& [i, j] : edges) {
        add(linked[i], j);
        add(linked[j], i);
    }
    std::vector<std::vector<int>> out;
    for (int v = 0; v < n; ++v)
        for (std::size_t k = 0; k < words; ++k)
            while (const std::uint64_t open = linked[v][k] & ~covered[v][k]) {
                std::vector<int> clique{v};
                bits members(words);
                add(members, v);
                bits common = linked[v];  // of all members
                const auto join = [&](int w) {
                    clique.push_back(w);
                    add(members, w);
                    for (std::size_t i = 0; i < words; ++i) common[i] &= linked[w][i];
                };
                join(static_cast<int>(k) * word + std::countr_zero(open));
                for (std::size_t i = 0; i < words; ++i)
                    while (common[i]) join(static_cast<int>(i) * word + std::countr_zero(common[i]));
                for (const int w : clique)
                    for (std::size_t i = 0; i < words; ++i) covered[w][i] |= members[i];
                out.push_back(std::move(clique));
            }
    return out;
}

milp_result solve_milp(const milp_model& m, const milp_options& o) { return o.nearby ? search_nearby(m, o) : run(m, o, o.time_limit); }

}  // namespace chitos
