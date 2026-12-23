#include "chitos/solve.hpp"

#include "chitos/placement.hpp"
#include "chitos/reach.hpp"
#include "chitos/select.hpp"

#include <algorithm>
#include <chrono>
#include <set>
#include <sstream>

namespace chitos {

namespace {

// s; which pins to leave out settles early, proving it takes far longer
constexpr double partial_limit = 30.0;

bool found(const selection& s) { return s.status == milp_status::optimal || s.status == milp_status::feasible; }

class stopwatch {
public:
    double seconds() const { return std::chrono::duration<double>(std::chrono::steady_clock::now() - start_).count(); }

private:
    std::chrono::steady_clock::time_point start_{std::chrono::steady_clock::now()};
};

solution routed(const board& b, const selection& sel, const stopwatch& clock)
{
    solution s{b, {}, {}, {}};
    s.routes = apply_selection(s.b, sel);
    s.check = check_routes(s.b, s.routes);
    s.stats.seconds = clock.seconds();
    if (found(sel)) s.stats.gap = sel.gap;
    s.stats.objective = sel.objective;
    s.stats.notes = b.notes;
    return s;
}

std::string no_answer(const selection& sel, double limit)
{
    if (sel.status == milp_status::infeasible) return "the cables and connectors do not all fit; there is not even a partial routing";
    std::ostringstream out;
    out << "no routing was found within " << limit << " s; move parts apart or raise milpTimeLimit";
    return out.str();
}

}  // namespace

verification check_routes(const board& b, const std::vector<net_route>& routes)
{
    board posed = b;
    place_contacts(posed);
    verification v = verify(posed.graph, posed.terminals, routes, pogo_close_tol, posed.params);
    const std::vector<std::string> misplaced = placement_errors(posed, routes);
    v.messages.insert(v.messages.end(), misplaced.begin(), misplaced.end());
    v.ok = v.ok && misplaced.empty();
    return v;
}

solution solve(const board& b, const std::function<void(const solution&)>& on_better)
{
    const stopwatch clock;
    const std::vector<offered_cable> offered = offer_cables(b);
    const reach_report reach = check_reach(b, offered);
    select_options o;
    o.lost = reach.lost;
    o.time_limit = b.params.milpTimeLimit;
    if (on_better)
        o.on_better = [&](const selection& sel) {
            const solution s = routed(b, sel, clock);
            if (s.check.ok) on_better(s);
        };
    selection sel = select_cables(b, offered, o);
    if (sel.status == milp_status::infeasible) {
        o.may_skip = true;
        o.on_better = {};
        o.time_limit = std::clamp(b.params.milpTimeLimit - clock.seconds(), 1.0, partial_limit);
        sel = select_cables(b, offered, o);
    }

    solution s = routed(b, sel, clock);
    std::vector<std::string> why = reach.messages;
    for (const net_pin& pin : sel.skipped)
        why.push_back(b.terminals[pin.net].net + ": no room for a cable to " + pin_label(b, pin) +
                      " beside the other cables, holes and connectors");
    if (!found(sel)) why.push_back(no_answer(sel, b.params.milpTimeLimit));
    s.check.messages.insert(s.check.messages.begin(), why.begin(), why.end());
    s.check.ok = s.check.ok && why.empty();
    return s;
}

std::vector<int> connectors_used(const solution& s)
{
    std::set<int> out;
    for (const net_route& r : s.routes)
        for (const int e : r.edges)
            if (s.b.graph.edges[e].kind == edge_kind::pogo) out.insert(s.b.graph.edges[e].group);
    return {out.begin(), out.end()};
}

int count_edges(const solution& s, int net, edge_kind kind)
{
    const std::vector<int>& edges = s.routes.at(net).edges;
    return static_cast<int>(std::count_if(edges.begin(), edges.end(), [&](int e) { return s.b.graph.edges[e].kind == kind; }));
}

}  // namespace chitos
