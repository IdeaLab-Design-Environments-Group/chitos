#include "routing/verify.hpp"

#include "geometry/overlap.hpp"

#include <algorithm>
#include <map>
#include <numeric>
#include <set>
#include <utility>

namespace chitos {

namespace {

class disjoint_sets {
public:
    explicit disjoint_sets(int n) : parent_(n) { std::iota(parent_.begin(), parent_.end(), 0); }

    int find(int v)
    {
        while (parent_[v] != v) {
            parent_[v] = parent_[parent_[v]];
            v = parent_[v];
        }
        return v;
    }

    // the smaller root wins, so roots do not depend on call order
    void unite(int a, int b)
    {
        a = find(a);
        b = find(b);
        if (a == b) return;
        if (b < a) std::swap(a, b);
        parent_[b] = a;
    }

private:
    std::vector<int> parent_;
};

bool valid_node(const routing_graph& g, int v) { return v >= 0 && v < static_cast<int>(g.nodes.size()); }

bool on_face(const edge& e) { return e.kind == edge_kind::run || e.kind == edge_kind::pad; }

std::string name_of(const routing_graph& g, int v)
{
    return g.nodes[v].label.empty() ? "node " + std::to_string(v) : g.nodes[v].label;
}

// A cable runs straight and bends only where it is locked, so a run into a hole goes through it and a run to a pogo pin
// crosses on it. It reaches a pad on the pad's side, and splits only at its net's pads, each holding at most its limit.
void check_cables(const routing_graph& g, const std::vector<terminal_set>& terminals, const std::vector<net_route>& routes,
                  std::vector<std::string>& problems)
{
    const std::vector<int> through = through_edges(g);
    for (const net_route& r : routes) {
        std::map<int, int> degree;
        for (const int i : r.edges)
            for (const int v : {g.edges[i].a, g.edges[i].b}) ++degree[v];
        std::set<int> pads;
        for (const terminal_set& t : terminals)
            if (t.net == r.net) pads.insert(t.nodes.begin(), t.nodes.end());
        for (const auto& [v, d] : degree) {
            const bool pad = pads.count(v) > 0;
            const int limit = pad ? g.nodes[v].cable_limit : 2;
            if (limit >= 0 && d > limit)
                problems.push_back(r.net + ": " + std::to_string(d) + " cables meet at " + name_of(g, v) +
                                   (pad ? ", over the pad's limit" : ", away from a pad"));
        }
        const std::set<int> uses(r.edges.begin(), r.edges.end());
        for (const int i : r.edges) {
            const edge& e = g.edges[i];
            if (!on_face(e)) continue;
            layer_side pad_side = layer_side::top;
            for (const int v : {e.a, e.b})
                if (g.nodes[v].kind != node_kind::hole && g.nodes[v].side != layer_side::none) pad_side = g.nodes[v].side;
            if (e.kind == edge_kind::pad && e.side != pad_side)
                problems.push_back(r.net + ": cable from " + name_of(g, e.a) + " to " + name_of(g, e.b) + " does not reach its pad on " +
                                   (pad_side == layer_side::top ? "top" : "the underside"));
            for (const int v : {e.a, e.b})
                if (through[v] >= 0 && !uses.count(through[v]))
                    problems.push_back(r.net + ": cable at " + name_of(g, v) + " does not go through its hole or pin");
        }
    }
}

// Cables on one side of a face neither cross nor touch, whatever their nets.
void check_room(const routing_graph& g, const std::vector<net_route>& routes, double cable, std::vector<std::string>& problems)
{
    struct run {
        const std::string& net;
        const edge& e;
        const node& a;
        const node& b;
    };
    std::vector<run> runs;
    for (const net_route& r : routes)
        for (const int i : r.edges) {
            const edge& e = g.edges[i];
            if (on_face(e) && g.nodes[e.a].pos != g.nodes[e.b].pos) runs.push_back({r.net, e, g.nodes[e.a], g.nodes[e.b]});
        }
    const auto name = [&](const run& r) { return r.net + " from " + name_of(g, r.e.a) + " to " + name_of(g, r.e.b); };
    for (std::size_t i = 0; i < runs.size(); ++i)
        for (std::size_t j = i + 1; j < runs.size(); ++j) {
            const run& x = runs[i];
            const run& y = runs[j];
            if (x.e.side == y.e.side && x.a.face == y.a.face && cables_clash(x.a.pos, x.b.pos, y.a.pos, y.b.pos, cable))
                problems.push_back(name(x) + " and " + name(y) + " cross or touch on one side of the tile");
        }
}

// The tile between two drilled holes must stay at least params::holeWeb wide, whichever cables use them.
void check_holes(const routing_graph& g, const std::vector<net_route>& routes, const params& p, std::vector<std::string>& problems)
{
    std::vector<int> drilled;
    for (const net_route& r : routes)
        for (const int i : r.edges) {
            const edge& e = g.edges[i];
            if (e.kind == edge_kind::through) drilled.push_back(e.a);
            if (e.kind != edge_kind::pad) continue;
            for (const int v : {e.a, e.b})
                if (g.nodes[v].drilled) drilled.push_back(v);
        }
    constexpr double rounding = 1e-6;
    for (std::size_t i = 0; i < drilled.size(); ++i)
        for (std::size_t j = i + 1; j < drilled.size(); ++j) {
            const node& a = g.nodes[drilled[i]];
            const node& b = g.nodes[drilled[j]];
            const double apart = (a.pos - b.pos).norm();
            if (a.face != b.face || apart >= p.wire_pitch() - rounding) continue;
            problems.push_back("holes " + std::to_string(a.source_id) + " and " + std::to_string(b.source_id) + " on tile " +
                               std::to_string(a.face) + " are only " + std::to_string(apart) + " mm apart");
        }
}

}  // namespace

verification verify(const routing_graph& g, const std::vector<terminal_set>& terminals,
                    const std::vector<net_route>& routes, double close_tol, const params& p)
{
    verification out;
    const int n = static_cast<int>(g.nodes.size());
    disjoint_sets sets(n);
    std::vector<char> used(n, 0);

    for (const terminal_set& t : terminals)
        for (const int v : t.nodes)
            if (valid_node(g, v)) used[v] = 1;
            else out.messages.push_back(t.net + ": terminal node " + std::to_string(v) + " does not exist");

    if (routes.size() != terminals.size())
        out.messages.push_back(std::to_string(routes.size()) + " routes for " +
                               std::to_string(terminals.size()) + " nets");

    std::vector<net_route> known;  // without the edges that do not exist
    for (const net_route& r : routes) {
        known.push_back({r.net, {}});
        for (const int i : r.edges) {
            if (i < 0 || i >= static_cast<int>(g.edges.size()) || !valid_node(g, g.edges[i].a) ||
                !valid_node(g, g.edges[i].b)) {
                out.messages.push_back(r.net + ": edge " + std::to_string(i) + " does not exist");
                continue;
            }
            known.back().edges.push_back(i);
            const edge& e = g.edges[i];
            used[e.a] = 1;
            used[e.b] = 1;
            if (e.kind == edge_kind::pogo) {
                const double gap = (g.nodes[e.a].folded - g.nodes[e.b].folded).norm();
                if (gap > close_tol) {
                    out.messages.push_back(r.net + ": contact at " + name_of(g, e.a) + " open, ends " +
                                           std::to_string(gap) + " mm apart when folded");
                    continue;
                }
            }
            sets.unite(e.a, e.b);
        }
    }

    // a closed contact joins whatever is soldered to its two ends
    for (const edge& e : g.edges)
        if (e.kind == edge_kind::pogo && valid_node(g, e.a) && valid_node(g, e.b) && used[e.a] && used[e.b] &&
            (g.nodes[e.a].folded - g.nodes[e.b].folded).norm() <= close_tol)
            sets.unite(e.a, e.b);

    // nodes of one resource touch, whichever net uses them
    std::map<int, int> first_of_resource;
    for (int v = 0; v < n; ++v) {
        if (!used[v]) continue;
        const auto [it, inserted] = first_of_resource.try_emplace(g.nodes[v].resource, v);
        if (!inserted) sets.unite(it->second, v);
    }

    std::map<int, std::vector<int>> nets_at_root;  // net indices with a terminal in each component
    std::map<int, int> example_node;
    for (int i = 0; i < static_cast<int>(terminals.size()); ++i) {
        const terminal_set& t = terminals[i];
        net_check check;
        check.net = t.net;
        check.terminals = static_cast<int>(t.nodes.size());
        std::map<int, int> joined;  // terminals per component
        for (const int v : t.nodes)
            if (valid_node(g, v)) check.reached = std::max(check.reached, ++joined[sets.find(v)]);
        const auto largest = std::find_if(t.nodes.begin(), t.nodes.end(), [&](int v) { return valid_node(g, v) && joined.at(sets.find(v)) == check.reached; });
        const int root = largest == t.nodes.end() ? -1 : sets.find(*largest);
        for (const int v : t.nodes) {
            if (!valid_node(g, v)) continue;
            const int rv = sets.find(v);
            if (rv != root) out.messages.push_back(t.net + ": " + name_of(g, v) + " not reached");
            auto& nets = nets_at_root[rv];
            if (nets.empty() || nets.back() != i) nets.push_back(i);
            example_node.try_emplace(rv, v);
        }
        check.connected = check.reached == check.terminals;
        out.nets.push_back(check);
    }

    std::set<std::pair<int, int>> reported;
    for (const auto& [root, nets] : nets_at_root)
        for (std::size_t a = 0; a < nets.size(); ++a)
            for (std::size_t b = a + 1; b < nets.size(); ++b) {
                if (!reported.insert({nets[a], nets[b]}).second) continue;
                const int v = example_node[root];
                out.shorts.push_back(terminals[nets[a]].net + "-" + terminals[nets[b]].net +
                                     " short at " + name_of(g, v));
            }

    std::vector<std::string> problems;
    check_cables(g, terminals, known, problems);
    check_room(g, known, p.cableDiameter, problems);
    check_holes(g, known, p, problems);
    out.messages.insert(out.messages.end(), problems.begin(), problems.end());
    out.ok = out.shorts.empty() && problems.empty() && std::all_of(out.nets.begin(), out.nets.end(), [](const net_check& c) { return c.connected; });
    return out;
}

}  // namespace chitos
