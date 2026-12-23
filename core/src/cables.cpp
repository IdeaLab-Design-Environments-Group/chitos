#include "chitos/cables.hpp"

#include "chitos/funnel.hpp"
#include "chitos/homotopy.hpp"

#include <algorithm>
#include <cmath>
#include <limits>
#include <map>
#include <optional>
#include <queue>
#include <set>
#include <tuple>
#include <utility>

namespace chitos {

namespace {

constexpr double beyond = 1e3;  // mm, past any tile
constexpr double same_point = 1e-6;
constexpr double rounding = 1e-9;  // mm
constexpr double pass_step = 0.25;  // mm between tried pass-through positions
constexpr int pass_shifts = 2;  // pass-through positions tried per piece end
constexpr double ring_reach = 3.0;  // mm a pad ring slot may move out to clear its pad
constexpr int pad_ring_slots = 8;  // hole slots tried around each top pad

polygon box_polygon(const vec2& centre, const vec2& axis, double lo_x, double hi_x, double half_y)
{
    const vec2 across(-axis.y(), axis.x());
    return {centre + axis * lo_x - across * half_y, centre + axis * hi_x - across * half_y,
            centre + axis * hi_x + across * half_y, centre + axis * lo_x + across * half_y};
}

double to_segment(const vec2& q, const vec2& a, const vec2& b)
{
    const vec2 d = b - a;
    const double t = d.squaredNorm() > 0 ? std::clamp((q - a).dot(d) / d.squaredNorm(), 0.0, 1.0) : 0.0;
    return (q - (a + t * d)).norm();
}

double edge_distance(const polygon& ring, const vec2& q)
{
    double best = std::numeric_limits<double>::infinity();
    for (std::size_t i = 0; i < ring.size(); ++i) best = std::min(best, to_segment(q, ring[i], ring[(i + 1) % ring.size()]));
    return best;
}

layer_side other(layer_side s) { return s == layer_side::top ? layer_side::bottom : layer_side::top; }

bool hole_fits(const face_sides& fs, const vec2& q, const params& p)
{
    return contains(fs.top, q) && contains(fs.bottom, q) && edge_distance(fs.tile, q) >= p.holeEdgeClearance &&
           clear_of(fs.pads, q, p.hole_diameter() / 2 + p.holeWeb) && clear_of(fs.courtyards, q, p.hole_diameter() / 2);
}

// Where each side is free along the straight line between two points.
struct sight_line {
    double length{};
    std::vector<std::pair<double, double>> top;  // distances from the first point
    std::vector<std::pair<double, double>> bottom;
};

sight_line look_along(const face_sides& fs, const vec2& a, const vec2& b)
{
    return {(b - a).norm(), free_stretches(fs.top, a, b), free_stretches(fs.bottom, a, b)};
}

// A sight line walked from its first point, or back from its last.
struct walk {
    const sight_line& line;
    vec2 from;
    vec2 to;
    bool back{};

    vec2 at(double d) const { return from + (to - from) * (d / line.length); }

    // Whether side s is free from x to y along the way.
    bool free(layer_side s, double x, double y) const
    {
        const double lo = back ? line.length - y : x;
        const double hi = back ? line.length - x : y;
        const auto& stretches = s == layer_side::top ? line.top : line.bottom;
        return std::any_of(stretches.begin(), stretches.end(),
                           [&](const auto& f) { return f.first <= lo + rounding && hi <= f.second + rounding; });
    }
};

// How far along a way of `length` a pass-through hole can sit so that the way up to it is free on side sa and the rest
// on the other. Scans from `from` to `to`; the first fit is the shortest stretch on sa.
std::optional<double> find_pass(const face_sides& fs, const walk& w, layer_side sa, double length, double from, double to,
                                const params& p)
{
    for (double d = from; d <= to; d += pass_step) {
        if (!w.free(sa, 0, d)) return std::nullopt;  // nor is any longer stretch
        if (w.free(other(sa), d, length) && hole_fits(fs, w.at(d), p)) return d;
    }
    return std::nullopt;
}

bool holes_spaced(const std::vector<vec2>& holes, const params& p)
{
    for (std::size_t i = 0; i < holes.size(); ++i)
        for (std::size_t j = i + 1; j < holes.size(); ++j)
            if ((holes[i] - holes[j]).norm() < p.wire_pitch() - same_point) return false;
    return true;
}

struct path_result {
    std::vector<int> nodes;
    std::vector<int> arcs;  // arc index within out[node]
    double cost{};
};

double arc_cost(const cable_graph::arc& a, bool into_hole, const params& p)
{
    return p.wLen * a.length + p.wHole * (static_cast<double>(a.pass_holes.size()) + (into_hole ? 1 : 0));
}

using queue_item = std::pair<double, int>;
using cheapest_first = std::priority_queue<queue_item, std::vector<queue_item>, std::greater<>>;

// Cheapest way from every node to t.
std::vector<double> costs_to(const cable_graph& g, int t, const params& p)
{
    std::vector<double> cost(g.pos.size(), std::numeric_limits<double>::infinity());
    cheapest_first q;
    cost[t] = 0;
    q.push({0, t});
    while (!q.empty()) {
        const auto [c, v] = q.top();
        q.pop();
        if (c > cost[v]) continue;
        for (const auto& [u, i] : g.in[v]) {
            const double through = c + arc_cost(g.out[u][i], g.is_hole[v] != 0, p);
            if (through >= cost[u]) continue;
            cost[u] = through;
            q.push({through, u});
        }
    }
    return cost;
}

// The cheapest path past the banned nodes that does not start with a banned arc. to_goal holds costs_to(t), so the
// search hardly leaves the path it is after.
path_result shortest(const cable_graph& g, int s, int t, const std::vector<char>& banned_node,
                     const std::set<int>& banned_first, const std::vector<double>& to_goal, const params& p)
{
    const std::size_t n = g.pos.size();
    std::vector<double> dist(n, std::numeric_limits<double>::infinity());
    std::vector<std::pair<int, int>> via(n, {-1, -1});
    std::vector<char> done(n, 0);
    cheapest_first q;
    dist[s] = 0;
    q.push({to_goal[s], s});
    while (!q.empty()) {
        const int v = q.top().second;
        q.pop();
        if (done[v]) continue;
        done[v] = 1;
        if (v == t) break;
        for (int i = 0; i < static_cast<int>(g.out[v].size()); ++i) {
            const cable_graph::arc& a = g.out[v][i];
            if (banned_node[a.to] || done[a.to] || !std::isfinite(to_goal[a.to]) || (v == s && banned_first.count(i))) continue;
            const double nd = dist[v] + arc_cost(a, g.is_hole[a.to] != 0, p);
            if (nd < dist[a.to]) {
                dist[a.to] = nd;
                via[a.to] = {v, i};
                q.push({nd + to_goal[a.to], a.to});
            }
        }
    }
    path_result r;
    if (!std::isfinite(dist[t])) return r;
    r.cost = dist[t];
    for (int v = t; v != s; v = via[v].first) {
        r.nodes.push_back(v);
        r.arcs.push_back(via[v].second);
    }
    r.nodes.push_back(s);
    std::reverse(r.nodes.begin(), r.nodes.end());
    std::reverse(r.arcs.begin(), r.arcs.end());
    return r;
}

double path_cost(const cable_graph& g, const std::vector<int>& nodes, const std::vector<int>& arcs, std::size_t upto,
                 const params& p)
{
    double c = 0;
    for (std::size_t i = 0; i < upto; ++i) {
        const cable_graph::arc& a = g.out[nodes[i]][arcs[i]];
        c += arc_cost(a, g.is_hole[a.to] != 0, p);
    }
    return c;
}

// Yen's k shortest simple paths.
std::vector<path_result> k_shortest(const cable_graph& g, int s, int t, int k, const params& p)
{
    const int n = static_cast<int>(g.pos.size());
    std::vector<path_result> found;
    std::vector<path_result> pending;
    const std::vector<double> to_goal = costs_to(g, t, p);
    path_result first = shortest(g, s, t, std::vector<char>(n, 0), {}, to_goal, p);
    if (first.nodes.empty()) return found;
    found.push_back(first);
    while (static_cast<int>(found.size()) < k) {
        const path_result& last = found.back();
        for (std::size_t i = 0; i + 1 < last.nodes.size(); ++i) {
            const int spur = last.nodes[i];
            std::set<int> banned_first;
            for (const path_result& f : found)
                if (f.nodes.size() > i && std::equal(f.nodes.begin(), f.nodes.begin() + static_cast<long>(i) + 1,
                                                     last.nodes.begin()))
                    banned_first.insert(f.arcs[i]);
            std::vector<char> banned_node(n, 0);
            for (std::size_t j = 0; j < i; ++j) banned_node[last.nodes[j]] = 1;
            const path_result tail = shortest(g, spur, t, banned_node, banned_first, to_goal, p);
            if (tail.nodes.empty()) continue;
            path_result total;
            total.nodes.assign(last.nodes.begin(), last.nodes.begin() + static_cast<long>(i));
            total.arcs.assign(last.arcs.begin(), last.arcs.begin() + static_cast<long>(i));
            total.nodes.insert(total.nodes.end(), tail.nodes.begin(), tail.nodes.end());
            total.arcs.insert(total.arcs.end(), tail.arcs.begin(), tail.arcs.end());
            total.cost = path_cost(g, total.nodes, total.arcs, total.arcs.size(), p);
            const auto same = [&](const path_result& o) { return o.nodes == total.nodes && o.arcs == total.arcs; };
            if (std::none_of(found.begin(), found.end(), same) && std::none_of(pending.begin(), pending.end(), same))
                pending.push_back(total);
        }
        if (pending.empty()) break;
        const auto best = std::min_element(pending.begin(), pending.end(),
                                           [](const path_result& x, const path_result& y) { return x.cost < y.cost; });
        found.push_back(*best);
        pending.erase(best);
    }
    return found;
}

}  // namespace

bool clear_of(const std::vector<polygon>& rings, const vec2& q, double clearance)
{
    return std::none_of(rings.begin(), rings.end(), [&](const polygon& ring) {
        return edge_distance(ring, q) < clearance || contains(ring, q);
    });
}

double cable_margin(const params& p) { return p.cableDiameter / 2 + p.holeClearance; }

std::vector<obstacle> part_obstacles(const board& b, int face, layer_side side)
{
    // from the pad's inner edge outwards, half_width to either side
    const auto way_in = [](const part& pt, const part_pad& pad, double half_width) {
        const vec2 across(-pt.axis.y(), pt.axis.x());
        const double depth = std::abs(pad.out.dot(pt.axis)) * pad.size.x() + std::abs(pad.out.dot(across)) * pad.size.y();
        return box_polygon(pad.pos, pad.out, -depth / 2, beyond, half_width);
    };
    std::vector<obstacle> out;
    for (const part& pt : b.parts) {
        if (pt.face != face) continue;
        std::vector<const part_pad*> wired;
        for (const part_pad& pad : pt.pads)
            if (pad.wired && pad.side == layer_side::top) wired.push_back(&pad);
        for (const part_pad& pad : pt.pads) {
            if (pad.wired || (side == layer_side::bottom && !pad.leg)) continue;
            obstacle o{pad_outline(pt, pad), {}};
            if (side == layer_side::top)
                for (const part_pad* w : wired) {
                    const vec2 across(-w->out.y(), w->out.x());
                    const double width = std::abs(across.dot(pt.axis)) > 0.5 ? w->size.x() : w->size.y();
                    o.openings.push_back(way_in(pt, *w, width / 2));
                }
            out.push_back(std::move(o));
        }
        if (side == layer_side::bottom) continue;
        obstacle body{pt.body, {}};
        for (const part_pad* w : wired) body.openings.push_back(way_in(pt, *w, beyond));
        out.push_back(std::move(body));
        if (pt.cell) out.push_back({circle_polygon(pt.pos, *pt.cell), {}});
    }
    return out;
}

std::vector<obstacle> housing_obstacles(const board& b, int face)
{
    const params& p = b.params;
    std::vector<obstacle> out;
    for (std::size_t i = 0; i < b.connectors.size(); ++i) {
        const pogo_connector& c = b.connectors[i];
        if (b.connector_blocker[i] >= 0) continue;
        if (c.pin_face == face)
            out.push_back({box_polygon(c.male_centre, c.male_dir, -c.length / 2, c.length / 2, p.pogoHousingWidth / 2), {}});
        if (c.pad_face == face)
            out.push_back({box_polygon(c.female_centre, c.female_dir, -c.female_length / 2, c.female_length / 2,
                                       p.pogoFemaleWidth / 2), {}});
    }
    return out;
}

std::vector<polygon> pad_outlines(const board& b, int face)
{
    std::vector<polygon> out;
    for (const part& pt : b.parts)
        if (pt.face == face)
            for (const part_pad& pad : pt.pads) out.push_back(pad_outline(pt, pad));
    return out;
}

bool clear_of_pads(const board& b, int face, const vec2& q, double clearance)
{
    return clear_of(pad_outlines(b, face), q, clearance);
}

face_sides face_free_space(const board& b, int face)
{
    face_sides fs;
    fs.face = face;
    fs.tile = b.net.faces[face].flat;
    const double m = cable_margin(b.params);
    fs.top = free_region(fs.tile, part_obstacles(b, face, layer_side::top), m);
    fs.bottom = free_region(fs.tile, part_obstacles(b, face, layer_side::bottom), m);
    fs.top_tri = triangulate(fs.top);
    fs.top_corners = free_corners(fs.top);
    fs.pads = pad_outlines(b, face);
    for (const part& pt : b.parts)
        if (pt.face == face) fs.courtyards.push_back(pt.courtyard);
    return fs;
}

face_sides clear_of_housings(const board& b, face_sides fs)
{
    std::vector<obstacle> blocked = part_obstacles(b, fs.face, layer_side::bottom);
    for (obstacle& o : housing_obstacles(b, fs.face)) blocked.push_back(std::move(o));
    fs.bottom = free_region(fs.tile, blocked, cable_margin(b.params));
    return fs;
}

std::vector<vec2> hole_slots(const face_sides& fs, const std::vector<solder_point>& points, const params& p)
{
    std::set<int> bent;  // corners the taut paths bend at
    for (std::size_t i = 0; i < points.size(); ++i)
        for (std::size_t j = i + 1; j < points.size(); ++j)
            for (const auto& c : corridors(fs.top_tri, points[i].pos, points[j].pos, p.homotopyK)) {
                const std::vector<vec2> path = funnel(fs.top_tri, c, points[i].pos, points[j].pos);
                for (std::size_t k = 1; k + 1 < path.size(); ++k)
                    for (int ci = 0; ci < static_cast<int>(fs.top_corners.size()); ++ci)
                        if ((fs.top_corners[ci].pos - path[k]).norm() < 1e-6) bent.insert(ci);
            }
    std::vector<vec2> slots;
    for (const int ci : bent)
        for (int k = 0; k < p.holeSlots; ++k) {
            const corner& c = fs.top_corners[ci];
            const vec2 q = c.pos + c.bisector * (p.hole_diameter() / 2 + p.holeWeb + k * p.wire_pitch());
            if (!hole_fits(fs, q, p)) continue;
            if (std::any_of(slots.begin(), slots.end(), [&](const vec2& s) { return (s - q).norm() < p.wire_pitch(); }))
                continue;
            slots.push_back(q);
        }
    // a ring around each top pad, so several cables leaving one pad can each dive through their own hole
    const double ring = p.wire_pitch();
    for (const solder_point& sp : points) {
        if (sp.side != layer_side::top) continue;
        for (int k = 0; k < pad_ring_slots; ++k) {
            const vec2 dir(std::cos(2 * M_PI * k / pad_ring_slots), std::sin(2 * M_PI * k / pad_ring_slots));
            // pushed out until it clears the pad itself
            double d = ring;
            while (d <= ring + ring_reach && !hole_fits(fs, sp.pos + d * dir, p)) d += pass_step;
            const vec2 q = sp.pos + d * dir;
            if (d > ring + ring_reach) continue;
            if (std::any_of(slots.begin(), slots.end(), [&](const vec2& s) { return (s - q).norm() < p.wire_pitch(); }))
                continue;
            slots.push_back(q);
        }
    }
    return slots;
}

std::vector<vec2> pin_approach_slots(const face_sides& fs, const board& b, const params& p)
{
    vec2 centre = vec2::Zero();
    for (const vec2& c : fs.tile) centre += c;
    centre /= static_cast<double>(fs.tile.size());
    std::vector<vec2> out;
    for (const pogo_connector& c : b.connectors) {
        if (c.pin_face != fs.face && c.pad_face != fs.face) continue;
        const vec2& dir = c.pin_face == fs.face ? c.male_dir : c.female_dir;
        const vec2& mid = c.pin_face == fs.face ? c.male_centre : c.female_centre;
        vec2 in(-dir.y(), dir.x());
        if (in.dot(centre - mid) < 0) in = -in;
        for (std::size_t k = 0; k < c.pairs.size(); ++k) {
            const int q = c.pairs[k];
            const int v = c.pin_face == fs.face ? b.pogo_pin_nodes[q] : b.pogo_pad_nodes[q];
            // every other pin a wire pitch further out: neighbouring slots one pin pitch apart would clash
            const double width = c.pin_face == fs.face ? p.pogoHousingWidth : p.pogoFemaleWidth;
            const double reach = width / 2 + p.hole_diameter() / 2 + p.holeWeb +
                                 static_cast<double>(k % 2) * p.wire_pitch();
            const vec2 s = b.graph.nodes[v].pos + in * reach;
            if (hole_fits(fs, s, p)) out.push_back(s);
        }
    }
    return out;
}

cable_graph build_cable_graph(const face_sides& fs, const std::vector<vec2>& slots,
                              const std::vector<solder_point>& points, const params& p)
{
    cable_graph g;
    const auto add = [&](const vec2& pos, layer_side s, bool hole) {
        g.pos.push_back(pos);
        g.side.push_back(s);
        g.is_hole.push_back(hole ? 1 : 0);
        g.out.emplace_back();
        return static_cast<int>(g.pos.size()) - 1;
    };
    // a slot has an arrival and a departure node per side; arriving on one side leaves on the other
    struct slot_nodes {
        int in_top, in_bottom, out_top, out_bottom;
    };
    std::vector<slot_nodes> sn;
    for (const vec2& q : slots) {
        slot_nodes s{add(q, layer_side::top, true), add(q, layer_side::bottom, true), add(q, layer_side::top, false),
                     add(q, layer_side::bottom, false)};
        g.out[s.in_top].push_back({s.out_bottom, 0, {}, layer_side::bottom});
        g.out[s.in_bottom].push_back({s.out_top, 0, {}, layer_side::top});
        sn.push_back(s);
    }
    for (const solder_point& sp : points) {
        g.start_of.push_back(add(sp.pos, sp.side, false));
        g.end_of.push_back(add(sp.pos, sp.side, false));
        g.solder_node.push_back(sp.node);
    }

    struct end {
        int node;
        std::size_t place;  // slots first, then solder points
        vec2 pos;
        layer_side side;
        bool hole;
    };
    std::vector<end> starts;
    std::vector<end> ends;
    for (std::size_t i = 0; i < sn.size(); ++i) {
        const slot_nodes& s = sn[i];
        starts.push_back({s.out_top, i, slots[i], layer_side::top, true});
        starts.push_back({s.out_bottom, i, slots[i], layer_side::bottom, true});
        ends.push_back({s.in_top, i, slots[i], layer_side::top, true});
        ends.push_back({s.in_bottom, i, slots[i], layer_side::bottom, true});
    }
    for (std::size_t i = 0; i < points.size(); ++i) {
        starts.push_back({g.start_of[i], slots.size() + i, points[i].pos, points[i].side, false});
        ends.push_back({g.end_of[i], slots.size() + i, points[i].pos, points[i].side, false});
    }
    std::map<std::pair<std::size_t, std::size_t>, sight_line> lines;
    const auto from_to = [&](const end& a, const end& b) -> walk {
        const bool back = a.place > b.place;
        const auto [it, fresh] = lines.try_emplace(std::minmax(a.place, b.place));
        if (fresh) it->second = back ? look_along(fs, b.pos, a.pos) : look_along(fs, a.pos, b.pos);
        return {it->second, a.pos, b.pos, back};
    };

    const double hole_spacing = p.wire_pitch();
    // how far a pass-through hole stays off a piece's end
    const auto gap = [&](const end& e) { return e.hole ? hole_spacing : p.hole_diameter() / 2 + p.holeWeb; };
    for (const end& u : starts)
        for (const end& v : ends) {
            const double len = (v.pos - u.pos).norm();
            if (len <= same_point || len > p.maxRun) continue;
            if (u.hole && v.hole && len < hole_spacing) continue;
            const walk there = from_to(u, v);
            const walk back = from_to(v, u);
            if (u.side == v.side) {
                if (there.free(u.side, 0, len)) {
                    g.out[u.node].push_back({v.node, len, {}, u.side});
                    continue;
                }
                // dive: two pass-through holes, the middle on the other side
                // and the same one hole spacing further in, so two cables leaving one pad need not share a hole
                if (len <= gap(u) + gap(v) + p.wire_pitch()) continue;
                double from_u = gap(u);
                for (int shift = 0; shift < pass_shifts; ++shift) {
                    const auto d1 = find_pass(fs, there, u.side, len, from_u, len - gap(v) - p.wire_pitch(), p);
                    if (!d1) break;
                    const vec2 h1 = there.at(*d1);
                    double from_v = gap(v);
                    for (int shift2 = 0; shift2 < pass_shifts; ++shift2) {
                        const double middle = len - *d1;
                        const auto d2 = find_pass(fs, back, v.side, middle, from_v, middle - p.wire_pitch(), p);
                        if (!d2) break;
                        g.out[u.node].push_back({v.node, len, {h1, back.at(*d2)}, u.side});
                        from_v = *d2 + hole_spacing;
                    }
                    from_u = *d1 + hole_spacing;
                }
            } else if (len > gap(u) + gap(v)) {
                // the hole as near either end as it fits, and one hole spacing further in
                std::vector<vec2> placed;
                for (const auto& [way, a, b] : {std::tuple{there, u, v}, std::tuple{back, v, u}}) {
                    double from = gap(a);
                    for (int shift = 0; shift < pass_shifts; ++shift) {
                        const auto d = find_pass(fs, way, a.side, len, from, len - gap(b), p);
                        if (!d) break;
                        from = *d + hole_spacing;
                        const vec2 h = way.at(*d);
                        if (std::any_of(placed.begin(), placed.end(), [&](const vec2& q) { return (q - h).norm() < hole_spacing - same_point; }))
                            continue;
                        placed.push_back(h);
                        g.out[u.node].push_back({v.node, len, {h}, u.side});
                    }
                }
            }
        }
    g.in.resize(g.out.size());
    for (int v = 0; v < static_cast<int>(g.out.size()); ++v)
        for (int i = 0; i < static_cast<int>(g.out[v].size()); ++i) g.in[g.out[v][i].to].push_back({v, i});
    return g;
}

std::vector<cable_candidate> cable_candidates(const cable_graph& g, int face, int a, int b, const params& p)
{
    std::vector<cable_candidate> out;
    const int want = std::max(1, p.cableCandidates);
    for (const path_result& r : k_shortest(g, g.start_of[a], g.end_of[b], 2 * want, p)) {
        cable_candidate c;
        c.face = face;
        c.from = g.solder_node[a];
        c.to = g.solder_node[b];
        vec2 at = g.pos[r.nodes.front()];
        for (std::size_t i = 0; i < r.arcs.size(); ++i) {
            const cable_graph::arc& arc = g.out[r.nodes[i]][r.arcs[i]];
            const int to = arc.to;
            if (g.is_hole[to] == 0 && g.is_hole[r.nodes[i]] != 0) continue;  // the through step inside a slot
            layer_side s = arc.side;
            for (const vec2& h : arc.pass_holes) {
                c.segments.push_back({at, h, s});
                c.holes.push_back(h);
                at = h;
                s = other(s);
            }
            c.segments.push_back({at, g.pos[to], s});
            c.length += arc.length;
            at = g.pos[to];
            if (g.is_hole[to] != 0) c.holes.push_back(at);
        }
        if (static_cast<int>(c.holes.size()) > p.maxCableHoles || !holes_spaced(c.holes, p)) continue;
        out.push_back(std::move(c));
        if (static_cast<int>(out.size()) == want) break;
    }
    return out;
}

}  // namespace chitos
