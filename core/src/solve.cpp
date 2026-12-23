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

// Why the search left pins out, or found nothing at all.
std::vector<std::string> gaps_left(const board& b, const selection& sel)
{
    std::ostringstream limit;
    limit << " within " << b.params.milpTimeLimit << " s";
    if (!found(sel)) return {"no routing was found" + limit.str() + "; move parts apart or raise milpTimeLimit"};
    std::vector<std::string> out;
    for (const net_pin& pin : sel.skipped) {
        const std::string who = pin_label(b, pin);
        out.push_back(b.terminals[pin.net].net + ": " +
                      (sel.status == milp_status::optimal
                           ? "no room for a cable to " + who + " beside the other cables, holes and connectors"
                           : "no cable to " + who + " was found" + limit.str()));
    }
    return out;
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
    const selection sel = select_cables(b, offered, o);

    solution s = routed(b, sel, clock);
    std::vector<std::string> why = reach.messages;
    for (std::string& m : gaps_left(b, sel)) why.push_back(std::move(m));
    // the reasons already name the pads, so the verifier's list of what follows from them goes
    const auto explained = [&](const std::string& m) {
        return m.ends_with(" not reached") && std::any_of(why.begin(), why.end(), [&](const std::string& reason) {
            return reason.compare(0, reason.find(": ") + 2, m, 0, m.find(": ") + 2) == 0;
        });
    };
    if (found(sel)) std::erase_if(s.check.messages, explained);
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
