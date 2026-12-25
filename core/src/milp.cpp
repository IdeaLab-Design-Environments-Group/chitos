#include "chitos/milp.hpp"
#include "chitos/stopwatch.hpp"

#include <Highs.h>

#include <algorithm>
#include <array>
#include <cmath>
#include <functional>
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

// Prices, as shares of the gap allowed, that a small search leaves variables out at.
constexpr std::array dear_shares{0.01, 0.3, 1.0};
constexpr HighsInt small_search = 200;  // nodes
constexpr double small_search_time = 5;  // s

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
    std::function<bool()> stop;
};

milp_result run(const milp_model& m, const search& s)
{
    Highs h;
    configure(h, s.time_limit);
    h.setOptionValue("mip_heuristic_effort", 0.3);
    h.setOptionValue("mip_rel_gap", s.rel_gap);
    h.setOptionValue("mip_max_nodes", s.nodes);
    if (s.presolve) h.setOptionValue("presolve", "choose");
    // runs for minutes on crowded tiles and never looks at the clock
    h.setOptionValue("presolve_rule_off", HighsInt{1} << kPresolveRuleEnumeration);
    // nor does this
    h.setOptionValue("mip_find_analytic_centre", false);
    milp_result out;
    if (!load(h, m)) return out;
    if (!s.start.empty()) {
        HighsSolution start;
        start.col_value = s.start;
        h.setSolution(start);
    }
    h.setCallback([&](int kind, const std::string&, const HighsCallbackOutput* data, HighsCallbackInput* reply, void*) {
        if (kind == kCallbackMipInterrupt) reply->user_interrupt = s.stop();
        else s.on_better({milp_status::feasible, data->mip_solution, data->objective_function_value, data->mip_gap});
    });
    if (s.on_better) h.startCallback(kCallbackMipImprovingSolution);
    if (s.stop) h.startCallback(kCallbackMipInterrupt);
    if (h.run() == HighsStatus::kError) return out;
    out.status = status_of(h);
    if (h.getInfo().primal_solution_status == kSolutionStatusFeasible || h.getModelStatus() == HighsModelStatus::kModelEmpty) {
        out.values = h.getSolution().col_value;
        out.objective = h.getInfo().objective_function_value;
        out.gap = h.getInfo().mip_gap;
    }
    return out;
}

// Improves a solution part by part: the integers of all other parts keep their values.
class part_search {
public:
    part_search(const milp_model& m, const milp_options& o, double bound) : m_{m}, o_{o}, bound_{bound}, in_a_part_(m.cost.size(), 0)
    {
        for (const std::vector<int>& part : o.parts)
            for (const int v : part) in_a_part_[v] = 1;
    }

    // Goes on until no part gets better or the time is up.
    milp_result improve(milp_result best, double time_limit)
    {
        std::vector<char> worth(o_.parts.size(), 1);
        for (std::size_t i = 0, resting = 0; resting < worth.size() && clock_.seconds() < time_limit && !(o_.stop && o_.stop()); i = (i + 1) % worth.size()) {
            ++resting;
            if (!worth[i]) continue;
            worth[i] = 0;
            const milp_result r = improve_part(best, o_.parts[i], time_limit - clock_.seconds());
            if (r.values.empty() || r.objective > best.objective - least_gain) continue;
            for (std::size_t j = 0; j < worth.size(); ++j)
                if (j != i && changed(o_.parts[j], best, r)) worth[j] = 1;
            best = against(r, bound_);
            resting = 0;
            if (o_.on_better) o_.on_better(best);
        }
        return best;
    }

private:
    static constexpr double least_gain = 1e-6;
    static constexpr double part_time = 2;  // s

    const milp_model& m_;
    const milp_options& o_;
    double bound_{};
    std::vector<char> in_a_part_;
    stopwatch clock_;

    static bool changed(const std::vector<int>& part, const milp_result& was, const milp_result& is)
    {
        return std::any_of(part.begin(), part.end(), [&](int v) { return std::round(was.values[v]) != std::round(is.values[v]); });
    }

    milp_result improve_part(const milp_result& best, const std::vector<int>& part, double time_left) const
    {
        milp_model held = m_;
        std::vector<char> open(m_.cost.size(), 0);
        for (const int v : part) open[v] = 1;
        for (std::size_t v = 0; v < open.size(); ++v)
            if (in_a_part_[v] && !open[v]) held.lower[v] = held.upper[v] = std::round(best.values[v]);
        const relaxation lp = relax(held, time_left);
        if (lp.status != milp_status::optimal || lp.bound > best.objective - least_gain) return {};
        // as without_dear, but the solution so far stays allowed
        const double dear = o_.rel_gap * std::abs(bound_);
        for (std::size_t v = 0; v < open.size(); ++v) {
            if (!m_.integer[v]) continue;
            const double at = std::round(best.values[v]);
            if (lp.reduced_cost[v] > dear && at == held.lower[v]) held.upper[v] = at;
            if (lp.reduced_cost[v] < -dear && at == held.upper[v]) held.lower[v] = at;
        }
        search s;
        s.time_limit = std::min(part_time, time_left);
        s.rel_gap = o_.rel_gap * std::abs(bound_) / std::max(std::abs(best.objective), 1.0);
        s.nodes = small_search;
        s.presolve = true;
        s.start = best.values;
        s.stop = o_.stop;
        return run(held, s);
    }
};

// The solution with these values, the others at their best.
milp_result complete(milp_model m, const std::vector<std::pair<int, double>>& values, double time_limit)
{
    for (const auto& [v, value] : values) m.lower[v] = m.upper[v] = value;
    search s;
    s.time_limit = time_limit;
    return run(m, s);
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
    const auto size = static_cast<std::size_t>(n);
    const auto at = [size](int a, int b) { return static_cast<std::size_t>(a) * size + static_cast<std::size_t>(b); };
    std::vector<std::vector<int>> adj(size);
    std::vector<bool> linked(size * size);
    std::vector<bool> covered(size * size);
    for (const auto& [i, j] : edges) {
        adj[i].push_back(j);
        adj[j].push_back(i);
        linked[at(i, j)] = linked[at(j, i)] = true;
    }
    for (auto& a : adj) std::sort(a.begin(), a.end());
    std::vector<std::vector<int>> out;
    for (int v = 0; v < n; ++v)
        for (const int u : adj[v]) {
            if (covered[at(u, v)]) continue;
            std::vector<int> clique{v, u};
            for (const int w : adj[v])
                if (w != u && std::all_of(clique.begin(), clique.end(), [&](int c) { return linked[at(c, w)]; }))
                    clique.push_back(w);
            for (const int a : clique)
                for (const int b : clique) covered[at(a, b)] = true;
            out.push_back(std::move(clique));
        }
    return out;
}

milp_result solve_milp(const milp_model& m, const milp_options& o)
{
    const stopwatch clock;
    const relaxation lp = relax(m, o.time_limit);
    if (lp.status == milp_status::infeasible) return {milp_status::infeasible, {}, 0, 0};
    const auto stopped = [&] { return o.stop && o.stop(); };
    milp_result best;
    if (lp.status == milp_status::optimal)
        for (const double share : dear_shares) {
            if (stopped()) break;
            search small;
            small.stop = o.stop;
            small.time_limit = std::min(small_search_time, (o.time_limit - clock.seconds()) / 4);
            small.rel_gap = o.rel_gap;
            small.nodes = small_search;
            small.presolve = true;
            if (o.on_better) small.on_better = [&](const milp_result& r) { o.on_better(against(r, lp.bound)); };
            const milp_result r = run(without_dear(m, lp, share * o.rel_gap * std::abs(lp.bound)), small);
            if (r.values.empty()) continue;
            best = against(r, lp.bound);
            break;
        }
    const auto done = [&] {
        if (!best.values.empty() && best.gap <= o.rel_gap) best.status = milp_status::optimal;
        return best.status == milp_status::optimal || (!best.values.empty() && ((o.good_enough && o.good_enough(best)) || stopped()));
    };
    if (best.values.empty() && o.start) {
        best = complete(m, o.start(), o.time_limit - clock.seconds());
        if (!best.values.empty()) best = against(best, lp.bound);
        if (!best.values.empty() && !done()) best = part_search{m, o, lp.bound}.improve(best, o.time_limit - clock.seconds());
    }
    if (done()) return best;
    search full;
    full.time_limit = o.time_limit - clock.seconds();
    full.rel_gap = o.rel_gap;
    full.start = best.values;
    full.stop = o.stop;
    if (o.on_better)
        full.on_better = [&](const milp_result& r) {
            if (best.values.empty() || r.objective < best.objective) o.on_better(r);
        };
    const milp_result r = run(m, full);
    return r.values.empty() && !best.values.empty() ? best : r;
}

}  // namespace chitos
