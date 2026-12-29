#include "routing/placement.hpp"

#include "routing/cables.hpp"

#include <algorithm>
#include <cmath>
#include <map>
#include <numeric>
#include <set>

namespace chitos {

namespace {

constexpr double rounding = 1e-6;  // mm

template <typename Visit>
void each_edge(const board& b, const std::vector<net_route>& routes, Visit visit)
{
    for (const net_route& r : routes)
        for (const int e : r.edges) visit(r, b.graph.edges[e]);
}

bool on_face(const edge& e) { return e.kind == edge_kind::run || e.kind == edge_kind::pad; }

std::string piece_label(const board& b, const edge& e)
{
    return "cable from " + b.graph.nodes[e.a].label + " to " + b.graph.nodes[e.b].label;
}

std::string on_tile(int face) { return " on tile " + std::to_string(face); }

}  // namespace

std::vector<int> connectors_used(const board& b, const std::vector<net_route>& routes)
{
    std::set<int> out;
    each_edge(b, routes, [&](const net_route&, const edge& e) {
        if (e.kind == edge_kind::pogo) out.insert(e.group);
    });
    return {out.begin(), out.end()};
}

bool runs_into_housing(const pogo_connector& c, int face, const vec2& s, const vec2& e, const params& p)
{
    const double r = p.cableDiameter / 2;
    const int n = std::max(1, static_cast<int>(std::ceil((e - s).norm() / (r / 2))));
    for (int i = 0; i <= n; ++i)
        if (pogo_covers(c, face, s + (e - s) * (static_cast<double>(i) / n), r, p)) return true;
    return false;
}

std::vector<std::string> piece_errors(const board& b, const std::vector<net_route>& routes)
{
    std::map<int, face_sides> space;
    std::vector<std::string> out;
    each_edge(b, routes, [&](const net_route& r, const edge& e) {
        if (!on_face(e)) return;
        const node& from = b.graph.nodes[e.a];
        const node& to = b.graph.nodes[e.b];
        if (from.face != to.face) {
            out.push_back(r.net + ": " + piece_label(b, e) + " leaves its tile");
            return;
        }
        auto it = space.find(from.face);
        if (it == space.end()) it = space.emplace(from.face, face_free_space(b, from.face)).first;
        const region& free = e.side == layer_side::bottom ? it->second.bottom : it->second.top;
        if (!segment_inside(free, from.pos, to.pos))
            out.push_back(r.net + ": " + piece_label(b, e) + " runs off the tile or into a part" + on_tile(from.face));
    });
    return out;
}

std::vector<std::string> hole_errors(const board& b, const std::vector<net_route>& routes)
{
    const params& p = b.params;
    std::vector<std::string> out;
    each_edge(b, routes, [&](const net_route& r, const edge& e) {
        const node& hole = b.graph.nodes[e.a];
        if (e.kind != edge_kind::through || hole.kind != node_kind::hole) return;
        if (!clear_of_pads(b, hole.face, hole.pos, p.hole_diameter() / 2 + p.holeWeb - rounding))
            out.push_back(r.net + ": " + hole.label + " is on a pad" + on_tile(hole.face));
        if (!well_inside(printed_tile(b.net, hole.face), hole.pos, p.hole_diameter() / 2 + p.holeWeb - rounding))
            out.push_back(r.net + ": " + hole.label + " is too close to the edge" + on_tile(hole.face));
        for (const part& pt : b.parts)
            if (pt.face == hole.face && !clear_of({pt.courtyard}, hole.pos, p.hole_diameter() / 2 - rounding))
                out.push_back(r.net + ": " + hole.label + " is under " + pt.id);
    });
    return out;
}

std::vector<std::string> housing_errors(const board& b, const std::vector<net_route>& routes)
{
    const params& p = b.params;
    const std::vector<int> used = connectors_used(b, routes);
    std::vector<std::string> out;
    for (const int c : used) {
        const pogo_connector& con = b.connectors[c];
        const std::string name = "connector " + std::to_string(c);
        if (const int i = b.connector_blocker[c]; i >= 0) out.push_back(name + " is where " + b.parts[i].id + " stands");
        for (const int d : used)
            if (d > c && pogo_clash(con, b.connectors[d], p)) out.push_back(name + " and connector " + std::to_string(d) + " are in each other's way");
        std::vector<int> tails;
        for (const int q : con.pairs) {
            tails.push_back(b.pogo_pin_nodes[q]);
            tails.push_back(b.pogo_pad_nodes[q]);
        }
        each_edge(b, routes, [&](const net_route& r, const edge& e) {
            const node& from = b.graph.nodes[e.a];
            const node& to = b.graph.nodes[e.b];
            if (e.kind == edge_kind::through && from.kind == node_kind::hole &&
                pogo_covers(con, from.face, from.pos, p.hole_diameter() / 2, p))
                out.push_back(r.net + ": " + from.label + " is under " + name);
            if (e.kind == edge_kind::through && from.kind == node_kind::hole)
                for (const int v : tails)
                    if (b.graph.nodes[v].face == from.face && crowds_tail(from.pos, b.graph.nodes[v].pos, p))
                        out.push_back(r.net + ": " + from.label + " is too close to " + b.graph.nodes[v].label);
            if (!on_face(e) || from.face != to.face) return;
            if (e.side == layer_side::bottom && runs_into_housing(con, from.face, from.pos, to.pos, p))
                out.push_back(r.net + ": " + piece_label(b, e) + " runs into " + name);
            for (const int v : tails)
                if (v != e.a && v != e.b && b.graph.nodes[v].face == from.face &&
                    segment_distance(b.graph.nodes[v].pos, from.pos, to.pos) < p.cableDiameter / 2)
                    out.push_back(r.net + ": " + piece_label(b, e) + " lies over " + b.graph.nodes[v].label);
        });
    }
    return out;
}

std::vector<std::string> tile_tree_errors(const board& b, const std::vector<net_route>& routes)
{
    std::vector<std::string> out;
    std::vector<int> tree(b.net.faces.size());  // per tile, the number of the tree it is in
    std::iota(tree.begin(), tree.end(), 0);
    for (const int c : connectors_used(b, routes)) {
        const pogo_connector& con = b.connectors[c];
        const int kept = tree[con.pin_face];
        const int joined = tree[con.pad_face];
        if (kept == joined)
            out.push_back("connector " + std::to_string(c) + " closes a loop: tiles " + std::to_string(con.pin_face) + " and " +
                          std::to_string(con.pad_face) + " are joined without it");
        std::replace(tree.begin(), tree.end(), joined, kept);
    }
    for (const terminal_set& t : b.terminals) {
        std::set<int> tiles;
        for (const int v : t.nodes) tiles.insert(b.graph.nodes[v].face);
        if (tiles.size() < 2) continue;
        const int first = b.graph.nodes[t.nodes.front()].face;
        for (const int tile : tiles)
            if (tree[tile] != tree[first])
                out.push_back(t.net + ": no connectors join tile " + std::to_string(tile) + " to tile " + std::to_string(first));
    }
    return out;
}

std::vector<std::string> placement_errors(const board& b, const std::vector<net_route>& routes)
{
    std::vector<std::string> out = piece_errors(b, routes);
    for (const auto& more : {hole_errors(b, routes), housing_errors(b, routes)}) out.insert(out.end(), more.begin(), more.end());
    return out;
}

}  // namespace chitos
