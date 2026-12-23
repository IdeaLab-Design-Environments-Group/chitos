#include "chitos/solve.hpp"

#include "chitos/placement.hpp"
#include "chitos/reach.hpp"
#include "chitos/select.hpp"
#include "chitos/tile_tree.hpp"

#include <algorithm>
#include <chrono>
#include <functional>
#include <iterator>
#include <map>
#include <set>
#include <sstream>
#include <tuple>
#include <utility>

namespace chitos {

namespace {

constexpr int offer_turns = 4;  // times more cables are offered while pins are left out

bool found(const selection& s) { return s.status == milp_status::optimal || s.status == milp_status::feasible; }

// The one that leaves fewer pins out, then the cheaper one.
selection better_of(selection a, selection b)
{
    if (!found(b)) return a;
    return std::pair{b.skipped.size(), b.objective} <= std::pair{a.skipped.size(), a.objective} ? b : a;
}

// Adds the cables that are not among those offered. Returns whether there were any.
bool add_new(std::vector<offered_cable>& offered, std::vector<offered_cable> more)
{
    std::map<std::tuple<int, int, int>, std::vector<std::vector<vec2>>> known;  // hole lists by net and ends
    const auto ends = [](const offered_cable& o) { return std::tuple{o.net, o.cable.from, o.cable.to}; };
    for (const offered_cable& o : offered) known[ends(o)].push_back(o.cable.holes);
    std::erase_if(more, [&](const offered_cable& o) {
        const auto& same = known[ends(o)];
        return std::find(same.begin(), same.end(), o.cable.holes) != same.end();
    });
    std::move(more.begin(), more.end(), std::back_inserter(offered));
    return !more.empty();
}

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

// More nets than any connector has pins, or an empty string. All of them may have to go through one joint.
std::string too_few_pins(const board& b)
{
    std::map<std::size_t, std::set<int>, std::greater<>> joints;  // by pins of their connectors
    for (const pogo_connector& c : b.connectors) joints[c.pairs.size()].insert(c.seam);
    const int nets = crossing_nets(b.parts);
    if (joints.empty() || nets <= static_cast<int>(joints.begin()->first)) return "";
    const std::vector<joint> all = net_joints(b.net);
    std::string sizes;
    for (const auto& [pins, at] : joints) {
        sizes += (sizes.empty() ? "" : "; ") + std::to_string(pins) + " at ";
        for (const int j : at) sizes += (j == *at.begin() ? "" : ", ") + joint_label(all, j);
    }
    return std::to_string(nets) + " nets join parts on different tiles, more than a connector has pins: " + sizes;
}

// Why the search left pins out, or found nothing at all.
std::vector<std::string> gaps_left(const board& b, const selection& sel)
{
    std::ostringstream limit;
    limit << " within " << b.params.milpTimeLimit << " s";
    if (!found(sel)) return {"no routing was found" + limit.str() + "; move parts apart or raise milpTimeLimit"};
    std::vector<std::string> out;
    if (const std::string few = too_few_pins(b); !sel.skipped.empty() && !few.empty()) out.push_back(few);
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
    for (const auto& errors : {placement_errors(posed, routes), tile_tree_errors(posed, routes)}) {
        v.messages.insert(v.messages.end(), errors.begin(), errors.end());
        v.ok = v.ok && errors.empty();
    }
    return v;
}

solution solve(const board& b, const std::function<void(const solution&)>& on_better)
{
    const stopwatch clock;
    std::vector<offered_cable> offered = offer_cables(b);
    const reach_report reach = check_reach(b, offered);
    select_options o;
    o.lost = reach.lost;
    if (on_better)
        o.on_better = [&](const selection& sel) {
            const solution s = routed(b, sel, clock);
            if (s.check.ok) on_better(s);
        };
    const auto select = [&](bool settle) {
        o.settle = settle;
        o.time_limit = b.params.milpTimeLimit - clock.seconds();
        return select_cables(b, offered, o);
    };
    selection sel = select(true);
    for (int turn = 0; turn < offer_turns && !sel.skipped.empty(); ++turn) {
        if (!add_new(offered, offer_cables(b, sel.cables))) break;
        sel = better_of(std::move(sel), select(true));
    }
    if (!sel.skipped.empty()) sel = better_of(std::move(sel), select(false));

    solution s = routed(b, sel, clock);
    std::vector<std::string> why = reach.messages;
    for (std::string& m : gaps_left(b, sel)) why.push_back(std::move(m));
    // the reasons already name the pads, so the verifier's list of what follows from them goes
    const auto explained = [&](const std::string& m) {
        const bool follows = m.ends_with(" not reached") || m.find(": no connectors join tile ") != std::string::npos;
        return follows && std::any_of(why.begin(), why.end(), [&](const std::string& reason) {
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
