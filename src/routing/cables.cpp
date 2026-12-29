#include "routing/cables.hpp"

#include "geometry/funnel.hpp"
#include "geometry/homotopy.hpp"
#include "geometry/overlap.hpp"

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

// mm, as in net-outlines.ts and cable-geometry.ts
constexpr double tile_gap = 0.8;
constexpr double widest_gap = 4;
constexpr double tile_thickness = 1.5;

constexpr double beyond = 1e3;  // mm, past any tile
constexpr double same_point = 1e-6;
constexpr double rounding = 1e-9;  // mm
constexpr double pass_step = 0.25;  // mm between tried pass-through positions
constexpr int pass_shifts = 2;  // pass-through positions tried per piece end
constexpr double ring_reach = 3.0;  // mm a pad ring slot may move out to clear its pad
constexpr int pad_ring_slots = 8;  // hole slots tried around each top pad
constexpr double pair_reach = 8;  // mm from a tight pad within which two holes for it are sought
constexpr double pair_step = 0.5;  // mm between the places tried
constexpr double arc_wear = 0.25;  // of its cost, added to an arc per cable that took it
constexpr double clash_toll = 20;  // mm-equivalent price of passing where another cable lies
constexpr int search_turns = 4;  // searches per cable wanted between two points

polygon box_polygon(const vec2& centre, const vec2& axis, double lo_x, double hi_x, double half_y)
{
    const vec2 across(-axis.y(), axis.x());
    return {centre + axis * lo_x - across * half_y, centre + axis * hi_x - across * half_y,
            centre + axis * hi_x + across * half_y, centre + axis * lo_x + across * half_y};
}

double edge_distance(const polygon& ring, const vec2& q)
{
    double best = std::numeric_limits<double>::infinity();
    for (std::size_t i = 0; i < ring.size(); ++i) best = std::min(best, segment_distance(q, ring[i], ring[(i + 1) % ring.size()]));
    return best;
}

layer_side other(layer_side s) { return s == layer_side::top ? layer_side::bottom : layer_side::top; }

bool hole_fits(const face_sides& fs, const vec2& q, const params& p)
{
    const double rim = p.hole_diameter() / 2 + p.holeWeb;
    return contains(fs.top, q) && contains(fs.bottom, q) && well_inside(fs.plate, q, rim) && clear_of(fs.pads, q, rim) &&
           clear_of(fs.courtyards, q, p.hole_diameter() / 2);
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

// Whether two cables can leave a top pad straight into these holes.
bool both_leave(const vec2& pad, const vec2& x, const vec2& y, const params& p)
{
    return (x - y).norm() >= p.wire_pitch() && !cables_clash(pad, x, pad, y, p.cableDiameter);
}

// The nearest two places by a top pad that two cables can leave it through.
std::optional<std::pair<vec2, vec2>> tight_pair(const face_sides& fs, const vec2& pad, const params& p)
{
    std::vector<vec2> places;
    const int n = static_cast<int>(pair_reach / pair_step);
    for (int i = -n; i <= n; ++i)
        for (int j = -n; j <= n; ++j) {
            const vec2 q = pad + pair_step * vec2(i, j);
            if ((q - pad).norm() <= pair_reach && hole_fits(fs, q, p) && segment_inside(fs.top, pad, q)) places.push_back(q);
        }
    std::optional<std::pair<vec2, vec2>> best;
    double shortest = std::numeric_limits<double>::infinity();
    for (std::size_t i = 0; i < places.size(); ++i)
        for (std::size_t j = 0; j < i; ++j) {
            const double length = (places[i] - pad).norm() + (places[j] - pad).norm();
            if (length >= shortest || !both_leave(pad, places[i], places[j], p)) continue;
            shortest = length;
            best = {places[i], places[j]};
        }
    return best;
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
};

double arc_cost(const cable_graph::arc& a, bool into_hole, const params& p)
{
    return p.wLen * a.length + p.wHole * (static_cast<double>(a.pass_holes.size()) + (into_hole ? 1 : 0)) + a.toll;
}

// Whether the arc is the step through a hole slot, from its arrival to its departure node.
bool goes_through(const cable_graph& g, int from, const cable_graph::arc& a) { return g.is_hole[from] != 0 && g.is_hole[a.to] == 0; }

// Adds the arc's straight pieces and holes to a cable that has come to node `from`.
void lay(cable_candidate& c, const cable_graph& g, int from, const cable_graph::arc& a)
{
    vec2 at = g.pos[from];
    layer_side s = a.side;
    for (const vec2& h : a.pass_holes) {
        c.segments.push_back({at, h, s});
        c.holes.push_back(h);
        at = h;
        s = other(s);
    }
    c.segments.push_back({at, g.pos[a.to], s});
    c.length += a.length;
    if (g.is_hole[a.to] != 0) c.holes.push_back(g.pos[a.to]);
}

bool touches_itself(const cable_candidate& c, const params& p)
{
    for (std::size_t i = 0; i < c.segments.size(); ++i)
        for (std::size_t j = i + 2; j < c.segments.size(); j += 2)
            if (cables_clash(c.segments[i].a, c.segments[i].b, c.segments[j].a, c.segments[j].b, p.cableDiameter)) return true;
    return false;
}

using queue_item = std::pair<double, int>;
using cheapest_first = std::priority_queue<queue_item, std::vector<queue_item>, std::greater<>>;

// What the arcs and holes that earlier cables took cost on top, so that the next cable differs.
struct wear {
    std::vector<std::vector<std::pair<int, double>>> arcs;  // per node, by index in its out
    std::vector<double> holes;                              // per node
};

// The cheapest path with wear. to_goal holds costs_to(t), so the search hardly leaves the path it is after.
path_result shortest(const cable_graph& g, int s, int t, const wear& worn, const std::vector<double>& to_goal,
                     const params& p, const arc_test& closed)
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
            if (done[a.to] || !std::isfinite(to_goal[a.to])) continue;
            double nd = dist[v] + arc_cost(a, g.is_hole[a.to] != 0, p) + worn.holes[a.to];
            for (const auto& [arc, extra] : worn.arcs[v]) nd += arc == i ? extra : 0;
            if (nd < dist[a.to] && !(closed && closed(v, i))) {
                dist[a.to] = nd;
                via[a.to] = {v, i};
                q.push({nd + to_goal[a.to], a.to});
            }
        }
    }
    path_result r;
    if (!std::isfinite(dist[t])) return r;
    for (int v = t; v != s; v = via[v].first) {
        r.nodes.push_back(v);
        r.arcs.push_back(via[v].second);
    }
    r.nodes.push_back(s);
    std::reverse(r.nodes.begin(), r.nodes.end());
    std::reverse(r.arcs.begin(), r.arcs.end());
    return r;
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
            out.push_back({box_polygon(c.male_centre, c.male_dir, -c.length / 2, c.length / 2, c.male_width / 2), {}});
        if (c.pad_face == face)
            out.push_back({box_polygon(c.female_centre, c.female_dir, -c.female_length / 2, c.female_length / 2,
                                       p.pogoFemaleWidth / 2), {}});
    }
    return out;
}

std::vector<double> side_gaps(const net& net, int face)
{
    std::vector<double> gaps(net.faces[face].flat.size(), tile_gap);
    for (const joint& j : net_joints(net)) {
        const double closing = dihedral_angle(net, j) - M_PI;  // of the outer sides
        if (closing <= 0) continue;
        const double gap = std::clamp(tile_thickness * std::tan(closing / 2), tile_gap, widest_gap);
        if (j.face_a == face) gaps[j.side_a] = gap;
        if (j.face_b == face) gaps[j.side_b] = gap;
    }
    return gaps;
}

polygon printed_tile(const net& net, int face)
{
    return counter_clockwise(inset(net.faces[face].flat, side_gaps(net, face)));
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
    fs.plate = printed_tile(b.net, face);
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
    const auto add_apart = [&](std::vector<vec2>& to, const vec2& q) {
        const auto close = [&](const vec2& s) { return (s - q).norm() < p.wire_pitch(); };
        if (std::none_of(slots.begin(), slots.end(), close) && std::none_of(to.begin(), to.end(), close)) to.push_back(q);
    };
    // a ring around each top pad, so several cables leaving one pad can each dive through their own hole
    const double ring = p.wire_pitch();
    for (const solder_point& sp : points) {
        if (sp.side != layer_side::top) continue;
        std::vector<vec2> around;
        for (int k = 0; k < pad_ring_slots; ++k) {
            const vec2 dir(std::cos(2 * M_PI * k / pad_ring_slots), std::sin(2 * M_PI * k / pad_ring_slots));
            // pushed out until it clears the pad itself
            double d = ring;
            while (d <= ring + ring_reach && !hole_fits(fs, sp.pos + d * dir, p)) d += pass_step;
            if (d <= ring + ring_reach) add_apart(around, sp.pos + d * dir);
        }
        std::vector<vec2> seen;
        for (const std::vector<vec2>* list : {&slots, &around})
            std::copy_if(list->begin(), list->end(), std::back_inserter(seen), [&](const vec2& s) { return segment_inside(fs.top, sp.pos, s); });
        const bool room_for_two = std::any_of(seen.begin(), seen.end(), [&](const vec2& x) {
            return std::any_of(seen.begin(), seen.end(), [&](const vec2& y) { return both_leave(sp.pos, x, y, p); });
        });
        // the ring would take the room of the only two that fit
        if (const auto pair = room_for_two ? std::nullopt : tight_pair(fs, sp.pos, p)) {
            std::erase_if(around, [&](const vec2& s) { return segment_inside(fs.top, sp.pos, s); });
            around.insert(around.end(), {pair->first, pair->second});
        }
        slots.insert(slots.end(), around.begin(), around.end());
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
            const double width = c.pin_face == fs.face ? c.male_width : p.pogoFemaleWidth;
            const double reach = in.dot(mid - b.graph.nodes[v].pos) + width / 2 + p.hole_diameter() / 2 + p.holeWeb +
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

bool cables_clash(const cable_candidate& x, const cable_candidate& y, const params& p)
{
    for (const vec2& h : x.holes)
        for (const vec2& k : y.holes)
            if ((h - k).norm() < p.wire_pitch()) return true;
    for (const cable_segment& s : x.segments)
        for (const cable_segment& t : y.segments)
            if (s.side == t.side && cables_clash(s.a, s.b, t.a, t.b, p.cableDiameter)) return true;
    return false;
}

void keep_off(cable_graph& g, const std::vector<cable_candidate>& cables, const params& p)
{
    for (int v = 0; v < static_cast<int>(g.out.size()); ++v)
        for (cable_graph::arc& a : g.out[v]) {
            if (goes_through(g, v, a)) continue;
            cable_candidate piece;
            lay(piece, g, v, a);
            for (const cable_candidate& c : cables)
                if (cables_clash(piece, c, p)) a.toll += clash_toll;
        }
}

std::vector<double> costs_to(const cable_graph& g, int b, const params& p)
{
    const int t = g.end_of[b];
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

cable_candidate cable_piece(const cable_graph& g, int node, int arc)
{
    const auto solder_node = [&](const std::vector<int>& at, int v) {
        const auto it = std::find(at.begin(), at.end(), v);
        return it == at.end() ? -1 : g.solder_node[it - at.begin()];
    };
    const cable_graph::arc& a = g.out[node][arc];
    cable_candidate c;
    c.from = solder_node(g.start_of, node);
    c.to = solder_node(g.end_of, a.to);
    if (!goes_through(g, node, a)) lay(c, g, node, a);
    return c;
}

std::vector<cable_candidate> cable_candidates(const cable_graph& g, int face, int a, int b, const params& p)
{
    return cable_candidates(g, face, a, b, p, {}, costs_to(g, b, p));
}

std::vector<cable_candidate> cable_candidates(const cable_graph& g, int face, int a, int b, const params& p, const arc_test& closed,
                                              const std::vector<double>& to_goal)
{
    std::vector<cable_candidate> out;
    wear worn{std::vector<std::vector<std::pair<int, double>>>(g.out.size()), std::vector<double>(g.out.size(), 0.0)};
    const int want = std::max(1, p.cableCandidates);
    for (int turn = 0; turn < search_turns * want && static_cast<int>(out.size()) < want; ++turn) {
        const path_result r = shortest(g, g.start_of[a], g.end_of[b], worn, to_goal, p, closed);
        if (r.nodes.empty()) break;
        cable_candidate c;
        c.face = face;
        c.from = g.solder_node[a];
        c.to = g.solder_node[b];
        for (std::size_t i = 0; i < r.arcs.size(); ++i) {
            const int from = r.nodes[i];
            const cable_graph::arc& arc = g.out[from][r.arcs[i]];
            if (goes_through(g, from, arc)) continue;
            lay(c, g, from, arc);
            const bool into_hole = g.is_hole[arc.to] != 0;
            worn.arcs[from].push_back({r.arcs[i], arc_wear * arc_cost(arc, into_hole, p)});
            if (into_hole) worn.holes[arc.to] += p.wHole;
        }
        if (static_cast<int>(c.holes.size()) > p.maxCableHoles || !holes_spaced(c.holes, p) || touches_itself(c, p)) continue;
        if (std::any_of(out.begin(), out.end(), [&](const cable_candidate& o) { return o.holes == c.holes; })) continue;
        out.push_back(std::move(c));
    }
    return out;
}

}  // namespace chitos
