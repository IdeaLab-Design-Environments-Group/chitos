#include "routing/solve.hpp"

#include "routing/greedy.hpp"
#include "routing/placement.hpp"
#include "routing/reach.hpp"
#include "routing/select.hpp"
#include "base/stopwatch.hpp"
#include "routing/tile_router.hpp"
#include "routing/tile_tree.hpp"

#include <algorithm>
#include <functional>
#include <iterator>
#include <map>
#include <numeric>
#include <optional>
#include <set>
#include <sstream>
#include <tuple>
#include <utility>

namespace chitos {

namespace {

constexpr double tiles_share = 1.0 / 3;  // of the time left, for the way tile by tile
constexpr int offer_turns = 4;  // times more cables are offered while pins are left out
constexpr std::size_t most_clashes = 5'000'000;  // more take minutes and gigabytes to set up as one search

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

// More nets than any connector has pins, or an empty string. All of them may have to go through one joint.
std::string too_few_pins(const board& b)
{
    // joints by pins of their connectors: those the design sets, and those as large as fits
    std::map<std::size_t, std::set<int>, std::greater<>> set_by_design;
    std::map<std::size_t, std::set<int>, std::greater<>> largest;
    std::size_t most = 0;
    for (const pogo_connector& c : b.connectors) {
        const bool open = static_cast<std::size_t>(c.seam) < b.pins_open.size() && b.pins_open[c.seam];
        (open ? largest : set_by_design)[c.pairs.size()].insert(c.seam);
        most = std::max(most, c.pairs.size());
    }
    const int nets = crossing_nets(b.parts);
    if (most == 0 || nets <= static_cast<int>(most)) return "";
    const std::vector<joint> all = net_joints(b.net);
    std::string sizes;
    const auto list = [&](const auto& joints, const std::string& before, const std::string& after) {
        for (const auto& [pins, at] : joints) {
            sizes += (sizes.empty() ? "" : "; ") + before + std::to_string(pins) + after;
            for (const int j : at) sizes += (j == *at.begin() ? "" : ", ") + joint_label(all, j);
        }
    };
    list(set_by_design, "set to ", " at ");
    list(largest, "no more than ", " fit at ");
    return std::to_string(nets) + " nets join parts on different tiles, more than any connector has pins: " + sizes;
}

// Per pin left out, the pads of its net that would need one cable more than they take.
using full_pads = std::map<int, std::string>;

// Why the search left pins out, or found nothing at all. Without an end to it, only which.
std::vector<std::string> gaps_left(const board& b, const selection& sel, const full_pads& full, bool at_the_end)
{
    std::ostringstream limit;
    limit << " within " << b.params.milpTimeLimit << " s";
    if (!found(sel)) return {"no routing was found" + limit.str() + "; move parts apart or raise milpTimeLimit"};
    std::vector<std::string> out;
    for (const net_pin& pin : sel.skipped) {
        const std::string who = pin_label(b, pin);
        out.push_back(b.terminals[pin.net].net + ": " +
                      (!at_the_end ? "no cable to " + who + " yet"
                       : full.count(pin.pin) ? "no cable to " + who + ", because " + full.at(pin.pin)
                       : sel.status == milp_status::optimal
                           ? "no room for a cable to " + who + " beside the other cables, holes and connectors"
                           : "no cable to " + who + " was found" + limit.str()));
    }
    return out;
}

// A board, the cables offered on it and the best choice of them so far.
struct attempt {
    board b;
    std::vector<offered_cable> offered;
    clash_table clashes;
    reach_report reach;
    selection sel;
    bool wired{};      // every pad in reach is, by now
    stopwatch gained;  // since the last better choice

    bool complete() const { return found(sel) && reach.lost.empty() && sel.skipped.empty(); }
    std::pair<std::size_t, double> cost() const { return {reach.lost.size() + sel.skipped.size(), sel.objective}; }
};

std::size_t clash_count(const clash_table& t)
{
    return std::accumulate(t.cables.begin(), t.cables.end(), std::size_t{0}, [](std::size_t n, const std::vector<int>& of) { return n + of.size(); }) / 2;
}

// The pins on a net's way from its source to one of them, which is left out.
std::vector<int> between(const attempt& a, const greedy_routing& r, int net, int pin)
{
    const auto metal = [&](int v) { return a.b.graph.nodes[v].resource; };
    std::map<int, std::vector<int>> next;
    const auto link = [&](int v, int w) {
        next[metal(v)].push_back(metal(w));
        next[metal(w)].push_back(metal(v));
    };
    for (const int i : r.cables)
        if (a.offered[i].net == net) link(a.offered[i].cable.from, a.offered[i].cable.to);
    for (const auto& [q, n] : r.pogo_use)
        if (n == net) link(a.b.pogo_pin_nodes[q], a.b.pogo_pad_nodes[q]);
    std::map<int, int> before{{pin, pin}};
    std::vector<int> found{pin};
    for (std::size_t k = 0; k < found.size(); ++k)
        for (const int m : next[found[k]])
            if (before.emplace(m, found[k]).second) found.push_back(m);
    std::vector<int> out;
    const int source = metal(a.b.terminals[net].nodes.front());
    if (before.count(source))
        for (int m = source; m != pin; m = before.at(m)) out.push_back(m);
    return out;
}

// Routes on from a selection as if pads took any number of cables.
full_pads find_full_pads(const attempt& a, const selection& sel)
{
    board roomy = a.b;
    std::map<int, int> limit;  // per pad
    for (node& n : roomy.graph.nodes) {
        if (n.cable_limit < 0) continue;
        limit[n.resource] += n.cable_limit;
        n.cable_limit = -1;
    }
    const greedy_routing r = route_greedily(roomy, a.offered, a.clashes, a.reach.lost, 0, {sel.picks, sel.pogo_use, {}, 0});
    std::map<int, int> cables;
    for (const int i : r.cables)
        for (const int v : {a.offered[i].cable.from, a.offered[i].cable.to}) ++cables[a.b.graph.nodes[v].resource];
    full_pads out;
    for (const net_pin& pin : sel.skipped) {
        if (std::find(r.skipped.begin(), r.skipped.end(), pin) != r.skipped.end()) continue;
        std::map<int, std::vector<std::string>> full;  // by limit
        for (const int m : between(a, r, pin.net, pin.pin)) {
            const auto most = limit.find(m);
            if (most != limit.end() && cables[m] > most->second) full[most->second].push_back(pin_label(a.b, {pin.net, m}));
        }
        std::string why;
        for (const auto& [most, pads] : full) {
            why += why.empty() ? "" : ", and ";
            for (std::size_t k = 0; k < pads.size(); ++k) why += (k == 0 ? "" : " and ") + pads[k];
            why += (pads.size() == 1 ? " takes only " : " each take only ") + std::to_string(most) + (most == 1 ? " cable" : " cables");
        }
        if (!why.empty()) out[pin.pin] = why;
    }
    return out;
}

class router {
public:
    router(const board& design, std::function<void(const solution&)> on_better)
        : time_limit_{design.params.milpTimeLimit}, patience_{design.params.searchPatience}, too_few_pins_{too_few_pins(design)}, on_better_{std::move(on_better)}
    {
    }

    // Offers more cables, clear of those chosen, as long as pins are left out.
    attempt route(board b)
    {
        attempt a{std::move(b), {}, {}, {}, {}, false, {}};
        a.offered = offer_cables(a.b);
        a.reach = check_reach(a.b, a.offered);
        choose_quickly(a);
        if (a.sel.skipped.empty()) improve(a, true, patience_ / 2);
        if (a.sel.skipped.empty() && a.sel.status == milp_status::optimal) return a;
        go_tile_by_tile(a);
        const bool repaired = !a.sel.skipped.empty();
        improve(a, true, patience_);
        for (int turn = 0; turn < offer_turns && !a.sel.skipped.empty() && offer_more(a); ++turn) improve(a, true, patience_);
        // a repair takes the first way there is, so look for cheaper ones
        if (repaired && a.sel.skipped.empty() && offer_more(a)) improve(a, true, patience_);
        return a;
    }

    double time_left() const
    {
        const double limit = time_limit_ - clock_.seconds();
        return verified_ ? std::min(limit, patience_ - improved_.seconds()) : limit;
    }

    // Searches the cables on offer to the end.
    void finish(attempt& a) { improve(a, false, patience_); }

    // A choice of cables as routes, checked. The messages start with the reasons for the pads left out.
    solution result(const attempt& a, const selection& sel, bool at_the_end) const
    {
        solution s{a.b, {}, {}, {}};
        s.routes = apply_selection(s.b, sel);
        s.check = check_routes(s.b, s.routes);
        s.stats.seconds = clock_.seconds();
        s.stats.gap = sel.gap;
        s.stats.objective = sel.objective;
        s.stats.pads_left = a.reach.lost.size() + sel.skipped.size();

        std::vector<std::string> why = a.reach.messages;
        if (!sel.skipped.empty() && !too_few_pins_.empty()) why.push_back(too_few_pins_);
        const full_pads full = at_the_end && !sel.skipped.empty() ? find_full_pads(a, sel) : full_pads{};
        for (std::string& m : gaps_left(a.b, sel, full, at_the_end)) why.push_back(std::move(m));
        // they already name the pads, so the verifier's list of what follows from them goes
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

private:
    stopwatch clock_;
    double time_limit_{};
    double patience_{};
    std::string too_few_pins_;  // for the pins the design asks for, not those of a smaller try
    std::function<void(const solution&)> on_better_;
    std::optional<std::pair<std::size_t, double>> best_;  // cost of the best routing so far
    bool verified_{};                                     // whether it is complete and passed every check
    stopwatch improved_;                                  // since it was found

    void keep(attempt& a, const selection& sel)
    {
        a.wired = sel.skipped.empty();
        a.gained = {};
        const std::pair<std::size_t, double> cost{a.reach.lost.size() + sel.skipped.size(), sel.objective};
        if (best_ && cost >= *best_) return;
        best_ = cost;
        improved_ = {};
        const solution s = result(a, sel, false);
        verified_ = s.check.ok;
        if (on_better_) on_better_(s);
    }

    static void take_better(attempt& a, selection sel)
    {
        const auto cost = [](const selection& x) { return std::pair{x.skipped.size(), x.objective}; };
        if (!found(a.sel) || (found(sel) && cost(sel) <= cost(a.sel))) a.sel = std::move(sel);
    }

    // After the cables on offer have changed.
    void choose_quickly(attempt& a)
    {
        a.clashes = find_clashes(a.b, a.offered);
        select_options o;
        o.start = a.sel;
        o.lost = a.reach.lost;
        take_better(a, select_quickly(a.b, a.offered, a.clashes, o));
        keep(a, a.sel);
    }

    // More cables, clear of those chosen. Returns whether there were any.
    bool offer_more(attempt& a)
    {
        if (time_left() <= 0 || !add_new(a.offered, offer_cables(a.b, a.sel.cables))) return false;
        choose_quickly(a);
        return true;
    }

    void go_tile_by_tile(attempt& a)
    {
        const double until = clock_.seconds() + tiles_share * time_left();
        const std::size_t offered = a.offered.size();
        route_tile_by_tile(a.b, a.reach.lost, [&] { return clock_.seconds() > until; }, [&](const tiled_routing& r) {
            if (a.sel.skipped.empty() && r.cost >= a.sel.objective) return;
            a.offered.resize(offered);
            a.offered.insert(a.offered.end(), r.cables.begin(), r.cables.end());
            std::vector<int> picks(r.cables.size());
            std::iota(picks.begin(), picks.end(), static_cast<int>(offered));
            a.sel = complete_selection(a.b, a.offered, picks, r.pogo_use, r.cost);
            keep(a, a.sel);
        });
        if (a.offered.size() > offered) choose_quickly(a);
        for (double before = a.sel.objective; a.sel.skipped.empty() && offer_more(a) && a.sel.objective < before;) before = a.sel.objective;
    }

    // Ends after `patience` without a gain, once every pad in reach is wired. Boards too large for it keep their choice.
    void improve(attempt& a, bool settle, double patience)
    {
        if (clash_count(a.clashes) > most_clashes) return;
        select_options o;
        o.start = a.sel;
        o.lost = a.reach.lost;
        o.time_limit = time_left();
        o.settle = settle;
        o.on_better = [&](const selection& sel) { keep(a, sel); };
        o.stop = [&] { return time_left() <= 0 || (a.wired && a.gained.seconds() > patience); };
        take_better(a, select_cables(a.b, a.offered, a.clashes, o));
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
    router r{b, on_better};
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

    return r.result(best, best.sel, true);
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
