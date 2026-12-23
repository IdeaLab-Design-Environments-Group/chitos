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
#include <optional>
#include <set>
#include <sstream>
#include <tuple>
#include <utility>

namespace chitos {

namespace {

constexpr int offer_turns = 4;  // times more cables are offered while pins are left out

bool found(const selection& s) { return s.status == milp_status::optimal || s.status == milp_status::feasible; }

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
    for (const net_pin& pin : sel.skipped) {
        const std::string who = pin_label(b, pin);
        out.push_back(b.terminals[pin.net].net + ": " +
                      (sel.status == milp_status::optimal
                           ? "no room for a cable to " + who + " beside the other cables, holes and connectors"
                           : "no cable to " + who + " was found" + limit.str()));
    }
    return out;
}

// A board, the cables offered on it and the best choice of them so far.
struct attempt {
    board b;
    std::vector<offered_cable> offered;
    reach_report reach;
    selection sel;

    bool complete() const { return found(sel) && reach.lost.empty() && sel.skipped.empty(); }
    std::pair<std::size_t, double> cost() const { return {reach.lost.size() + sel.skipped.size(), sel.objective}; }
};

class router {
public:
    router(double time_limit, std::function<void(const solution&)> on_better)
        : time_limit_{time_limit}, on_better_{std::move(on_better)}
    {
    }

    // Offers more cables, clear of those chosen, as long as pins are left out.
    attempt route(board b) const
    {
        attempt a{std::move(b), {}, {}, {}};
        a.offered = offer_cables(a.b);
        a.reach = check_reach(a.b, a.offered);
        improve(a, true);
        for (int turn = 0; turn < offer_turns && !a.sel.skipped.empty() && time_left() > 0; ++turn) {
            if (!add_new(a.offered, offer_cables(a.b, a.sel.cables))) break;
            improve(a, true);
        }
        return a;
    }

    double time_left() const { return time_limit_ - clock_.seconds(); }

    // Searches the cables on offer to the end.
    void finish(attempt& a) const { improve(a, false); }

    solution result(const board& b, const selection& sel) const
    {
        solution s{b, {}, {}, {}};
        s.routes = apply_selection(s.b, sel);
        s.check = check_routes(s.b, s.routes);
        s.stats.seconds = clock_.seconds();
        if (found(sel)) s.stats.gap = sel.gap;
        s.stats.objective = sel.objective;
        s.stats.notes = b.notes;
        return s;
    }

private:
    stopwatch clock_;
    double time_limit_{};
    std::function<void(const solution&)> on_better_;

    void improve(attempt& a, bool settle) const
    {
        select_options o;
        o.lost = a.reach.lost;
        o.time_limit = time_left();
        o.settle = settle;
        if (on_better_)
            o.on_better = [&](const selection& sel) {
                const solution s = result(a.b, sel);
                if (s.check.ok) on_better_(s);
            };
        selection sel = select_cables(a.b, a.offered, o);
        const auto cost = [](const selection& x) { return std::pair{x.skipped.size(), x.objective}; };
        if (!found(a.sel) || (found(sel) && cost(sel) <= cost(a.sel))) a.sel = std::move(sel);
    }
};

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
    const router r{b.params.milpTimeLimit, on_better};
    attempt best = r.route(b);
    for (board tried = b; !best.complete() && r.time_left() > 0;) {
        // shorter connectors leave more room
        std::optional<board> smaller = with_fewer_pins(tried);
        if (!smaller) break;
        tried = std::move(*smaller);
        attempt next = r.route(tried);
        if (found(next.sel) && (!found(best.sel) || next.cost() < best.cost())) best = std::move(next);
    }
    if (!best.sel.skipped.empty() && r.time_left() > 0) r.finish(best);

    const selection& sel = best.sel;
    solution s = r.result(best.b, sel);
    std::vector<std::string> why = best.reach.messages;
    // the pins the design asked for, not those of a smaller try
    if (const std::string few = too_few_pins(b); !sel.skipped.empty() && !few.empty()) why.push_back(few);
    for (std::string& m : gaps_left(best.b, sel)) why.push_back(std::move(m));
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
