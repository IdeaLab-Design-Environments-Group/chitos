#include "routing/cables.hpp"

#include "geometry/funnel.hpp"
#include "geometry/homotopy.hpp"
#include "geometry/overlap.hpp"

#include <algorithm>
#include <cmath>
#include <limits>
#include <numeric>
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
constexpr std::size_t pass_shifts = 2;  // pass-through positions tried per piece end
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

// Whether a hole can go through where both sides are free.
bool web_fits(const face_sides& fs, const vec2& q, const params& p)
{
    const double rim = p.hole_diameter() / 2 + p.holeWeb;
    return well_inside(fs.plate, q, rim) && clear_of(fs.pads, q, rim) && clear_of(fs.courtyards, q, p.hole_diameter() / 2);
}

bool hole_fits(const face_sides& fs, const vec2& q, const params& p) { return contains(fs.top, q) && contains(fs.bottom, q) && web_fits(fs, q, p); }

// The straight line from one place to another.
struct sight_line {
    vec2 from;
    vec2 to;
    double length{};
    std::array<double, 2> reach{};              // how far the top and the bottom are free from the start
    std::array<double, 2> back{};               // and from the end
    std::array<std::vector<double>, 2> passes;  // how far along to a hole that takes a cable leaving on the top, or the bottom, to the other side

    vec2 at(double d) const { return from + (to - from) * (d / length); }
};

std::size_t index(layer_side s) { return s == layer_side::top ? 0 : 1; }

// Up to pass_shifts places for a hole between `lo` and `hi` along a line, where both sides are free: the first from
// `from` on, and the next at least a wire pitch further.
std::vector<double> find_passes(const face_sides& fs, const sight_line& line, double from, double lo, double hi, const params& p)
{
    std::vector<double> out;
    for (double d = from; d <= hi && out.size() < pass_shifts;) {
        if (d >= lo && web_fits(fs, line.at(d), p)) {
            out.push_back(d);
            d += p.wire_pitch();
        } else {
            d += pass_step;
        }
    }
    return out;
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

double run_cost(double length, std::size_t holes, const params& p) { return p.wLen * length + p.wHole * static_cast<double>(holes); }

// Adds the arc's straight pieces and holes to a cable that has come to its start.
void lay(cable_candidate& c, const cable_graph& g, const cable_graph::arc& a)
{
    vec2 at = g.pos[a.from];
    layer_side s = a.side;
    for (int k = 0; k < a.passes; ++k) {
        const vec2& h = a.pass_holes[k];
        c.segments.push_back({at, h, s});
        c.holes.push_back(h);
        at = h;
        s = other(s);
    }
    c.segments.push_back({at, g.pos[a.to], s});
    c.length += a.length;
    if (g.is_hole[a.to] != 0) c.holes.push_back(g.pos[a.to]);
}

// Whether two arcs that join the same two places are one line with the same holes and sides.
bool is_way_back(const cable_graph::arc& a, const cable_graph::arc& b)
{
    const layer_side last = b.passes % 2 == 0 ? b.side : other(b.side);
    return a.passes == b.passes && a.side == last && std::equal(a.pass_holes.begin(), a.pass_holes.begin() + a.passes, std::reverse_iterator(b.pass_holes.begin() + b.passes));
}

bool touches_itself(const cable_candidate& c, const params& p)
{
    for (std::size_t i = 0; i < c.segments.size(); ++i)
        for (std::size_t j = i + 2; j < c.segments.size(); j += 2)
            if (cables_clash(c.segments[i].a, c.segments[i].b, c.segments[j].a, c.segments[j].b, p.cableDiameter)) return true;
    return false;
}

constexpr double infinity = std::numeric_limits<double>::infinity();

using queue_item = std::pair<double, int>;
using cheapest_first = std::priority_queue<queue_item, std::vector<queue_item>, std::greater<>>;

// The cheapest way from every node to one.
std::vector<double> costs_to(const cable_graph& g, int goal)
{
    std::vector<double> cost(g.pos.size(), infinity);
    cheapest_first q;
    cost[goal] = 0;
    q.push({0, goal});
    while (!q.empty()) {
        const auto [c, v] = q.top();
        q.pop();
        if (c > cost[v]) continue;
        for (int k = g.first_in[v]; k < g.first_in[v + 1]; ++k) {
            const int i = g.in[k];
            const int u = g.arcs[i].from;
            const double through = c + g.steps[i].cost;
            if (through >= cost[u]) continue;
            cost[u] = through;
            q.push({through, u});
        }
    }
    return cost;
}

// What the arcs and holes that earlier cables took cost on top, so that the next cable differs.
struct wear {
    std::vector<std::pair<int, double>> arcs;
    std::vector<double> holes;  // per node
};

// The arcs of the cheapest path with wear, none if there is no path. to_goal holds costs_to(t), so the search hardly
// leaves the path it is after.
std::vector<int> shortest(const cable_graph& g, int s, int t, const wear& worn, const std::vector<double>& to_goal, const shape_set* closed)
{
    std::vector<double> dist(g.pos.size(), infinity);
    std::vector<int> via(g.pos.size(), -1);
    std::vector<char> done(g.pos.size(), 0);
    cheapest_first q;
    dist[s] = 0;
    q.push({to_goal[s], s});
    while (!q.empty()) {
        const int v = q.top().second;
        q.pop();
        if (done[v]) continue;
        done[v] = 1;
        if (v == t) break;
        std::vector<std::pair<int, double>> here;  // of the wear
        std::copy_if(worn.arcs.begin(), worn.arcs.end(), std::back_inserter(here), [&](const auto& arc) { return g.arcs[arc.first].from == v; });
        for (int i = g.first_out[v]; i < g.first_out[v + 1]; ++i) {
            const auto& [cost, to, shape] = g.steps[i];
            double nd = dist[v] + cost + worn.holes[to];
            if (nd >= dist[to] || nd + to_goal[to] > dist[t] || done[to] || (closed && closed->has(shape))) continue;
            for (const auto& [arc, extra] : here) nd += arc == i ? extra : 0;
            if (nd >= dist[to]) continue;
            dist[to] = nd;
            via[to] = i;
            q.push({nd + to_goal[to], to});
        }
    }
    std::vector<int> arcs;
    if (dist[t] < infinity)
        for (int v = t; v != s; v = g.arcs[via[v]].from) arcs.push_back(via[v]);
    std::reverse(arcs.begin(), arcs.end());
    return arcs;
}

// Margin a cable's centre keeps off tile edges and part bodies.
double cable_margin(const params& p) { return p.cableDiameter / 2 + p.holeClearance; }

// What parts put in a cable's way on one side of a face: bodies, cells and unwired pads on top, unwired legs below.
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

std::vector<polygon> pad_outlines(const board& b, int face)
{
    std::vector<polygon> out;
    for (const part& pt : b.parts)
        if (pt.face == face)
            for (const part_pad& pad : pt.pads) out.push_back(pad_outline(pt, pad));
    return out;
}

}  // namespace

bool clear_of(const std::vector<polygon>& rings, const vec2& q, double clearance)
{
    return std::none_of(rings.begin(), rings.end(), [&](const polygon& ring) {
        if (ring.empty()) return false;
        vec2 low = ring.front();
        vec2 high = low;
        for (const vec2& c : ring) {
            low = low.cwiseMin(c);
            high = high.cwiseMax(c);
        }
        if (((q - high).array() > clearance).any() || ((low - q).array() > clearance).any()) return false;
        return edge_distance(ring, q) < clearance || contains(ring, q);
    });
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
    const auto add = [&](const vec2& pos, bool hole) {
        g.pos.push_back(pos);
        g.is_hole.push_back(hole ? 1 : 0);
        return static_cast<int>(g.pos.size()) - 1;
    };
    struct end {
        int node;
        std::size_t place;  // slots first, then solder points
        layer_side side;
        bool hole;
    };
    std::vector<end> starts;
    std::vector<end> ends;
    for (std::size_t i = 0; i < slots.size(); ++i)
        for (const layer_side leaving : {layer_side::top, layer_side::bottom}) {
            const int v = add(slots[i], true);
            starts.push_back({v, i, leaving, true});
            ends.push_back({v, i, other(leaving), true});
        }
    for (std::size_t i = 0; i < points.size(); ++i) {
        const solder_point& sp = points[i];
        g.start_of.push_back(add(sp.pos, false));
        g.end_of.push_back(add(sp.pos, false));
        g.solder_node.push_back(sp.node);
        starts.push_back({g.start_of[i], slots.size() + i, sp.side, false});
        ends.push_back({g.end_of[i], slots.size() + i, sp.side, false});
    }
    const double hole_spacing = p.wire_pitch();
    // how far a pass-through hole stays off a place
    const auto gap = [&](std::size_t place) { return place < slots.size() ? hole_spacing : p.hole_diameter() / 2 + p.holeWeb; };
    const std::size_t places = slots.size() + points.size();
    std::vector<sight_line> lines(places * places);
    const auto look = [&](std::size_t i, std::size_t j) {
        sight_line& line = lines[i * places + j];
        sight_line& back = lines[j * places + i];
        line.from = back.to = g.pos[2 * i];
        line.to = back.from = g.pos[2 * j];
        line.length = back.length = (line.to - line.from).norm();
        if (line.length <= same_point || line.length > p.maxRun) return;
        for (const layer_side s : {layer_side::top, layer_side::bottom}) {
            const auto [from_i, from_j] = free_reach(s == layer_side::top ? fs.top : fs.bottom, line.from, line.to);
            line.reach[index(s)] = back.back[index(s)] = from_i;
            line.back[index(s)] = back.reach[index(s)] = from_j;
        }
        for (sight_line* l : {&line, &back})
            for (const layer_side s : {layer_side::top, layer_side::bottom}) {
                const double lo = l->length - l->back[index(other(s))] - rounding;
                const double hi = std::min(l->reach[index(s)] + rounding, l->length - gap(l == &line ? j : i));
                l->passes[index(s)] = find_passes(fs, *l, gap(l == &line ? i : j), lo, hi, p);
            }
    };
    for (std::size_t i = 0; i < places; ++i)
        for (std::size_t j = i + 1; j < places; ++j) look(i, j);

    const auto link = [&](const end& u, const end& v, double length, std::initializer_list<vec2> holes) {
        cable_graph::arc a{u.node, v.node, length, static_cast<int>(holes.size()), {}, u.side};
        std::copy(holes.begin(), holes.end(), a.pass_holes.begin());
        g.arcs.push_back(a);
        g.steps.push_back({run_cost(length, holes.size() + (v.hole ? 1 : 0), p), v.node, -1});
    };
    const auto link_all = [&](const end& u, const end& v) {
        const sight_line& there = lines[u.place * places + v.place];
        const sight_line& back = lines[v.place * places + u.place];
        const double len = there.length;
        if (len <= same_point || len > p.maxRun) return;
        if (u.hole && v.hole && len < hole_spacing) return;
        const std::vector<double>& from_u = there.passes[index(u.side)];
        if (u.side != v.side) {
            // the hole as near either end as it fits, and one hole spacing further in
            std::vector<vec2> placed;
            for (const sight_line* way : {&there, &back})
                for (const double d : way->passes[index(way == &there ? u.side : v.side)]) {
                    const vec2 h = way->at(d);
                    if (std::any_of(placed.begin(), placed.end(), [&](const vec2& q) { return (q - h).norm() < hole_spacing - same_point; })) continue;
                    placed.push_back(h);
                    link(u, v, len, {h});
                }
        } else if (there.reach[index(u.side)] >= len - rounding) {
            link(u, v, len, {});
        } else if (!from_u.empty()) {
            // dive: two pass-through holes, the middle on the other side
            // and the same one hole spacing further in, so two cables leaving one pad need not share a hole
            const double last = len - hole_spacing;  // for both holes' ways to their ends together
            const std::vector<double> from_v = find_passes(fs, back, gap(v.place), 0, std::min(back.reach[index(v.side)] + rounding, last - from_u.front()), p);
            for (const double d1 : from_u)
                for (const double d2 : from_v)
                    if (d1 + d2 <= last) link(u, v, len, {there.at(d1), back.at(d2)});
        }
    };
    for (const end& u : starts) {
        g.first_out.resize(u.node + 1, static_cast<int>(g.arcs.size()));
        for (const end& v : ends) link_all(u, v);
    }
    g.first_out.resize(g.pos.size() + 1, static_cast<int>(g.arcs.size()));

    g.first_in.assign(g.pos.size() + 1, 0);
    for (const cable_graph::arc& a : g.arcs) ++g.first_in[a.to + 1];
    std::partial_sum(g.first_in.begin(), g.first_in.end(), g.first_in.begin());
    std::vector<int> next = g.first_in;
    g.in.resize(g.arcs.size());
    for (int i = 0; i < static_cast<int>(g.arcs.size()); ++i) g.in[next[g.arcs[i].to]++] = i;
    g.to_goal.resize(points.size());

    std::vector<std::vector<int>> between(places * places);  // shapes by the places they lead from and to
    for (int i = 0; i < static_cast<int>(g.arcs.size()); ++i) {
        const std::size_t from = g.arcs[i].from / 2;
        const std::size_t to = g.arcs[i].to / 2;
        const std::vector<int>& back = between[to * places + from];
        const auto same = std::find_if(back.begin(), back.end(), [&](int shape) { return is_way_back(g.arcs[g.shapes[shape]], g.arcs[i]); });
        if (same != back.end()) {
            g.steps[i].shape = *same;
            continue;
        }
        g.steps[i].shape = static_cast<int>(g.shapes.size());
        between[from * places + to].push_back(g.steps[i].shape);
        g.shapes.push_back(i);
    }
    return g;
}

bool cables_clash(const cable_candidate& x, const cable_candidate& y, const params& p)
{
    const double pitch = p.wire_pitch();
    for (const vec2& h : x.holes)
        for (const vec2& k : y.holes)
            if ((h - k).norm() < pitch) return true;
    for (const cable_segment& s : x.segments)
        for (const cable_segment& t : y.segments)
            if (s.side == t.side && cables_clash(s.a, s.b, t.a, t.b, p.cableDiameter)) return true;
    return false;
}

void keep_off(cable_graph& g, const std::vector<cable_candidate>& cables, const params& p)
{
    for (std::size_t i = 0; i < g.arcs.size(); ++i) {
        cable_candidate piece;
        lay(piece, g, g.arcs[i]);
        g.steps[i].cost = cable_cost(piece, p);
        for (const cable_candidate& c : cables)
            if (cables_clash(piece, c, p)) g.steps[i].cost += clash_toll;
    }
    for (std::vector<double>& known : g.to_goal) known.clear();
}

double cable_cost(const cable_candidate& c, const params& p) { return run_cost(c.length, c.holes.size(), p); }

cable_candidate cable_piece(const cable_graph& g, int shape)
{
    const auto solder_node = [&](const std::vector<int>& at, int v) {
        const auto it = std::lower_bound(at.begin(), at.end(), v);
        return it == at.end() || *it != v ? -1 : g.solder_node[it - at.begin()];
    };
    const cable_graph::arc& a = g.arcs[g.shapes[shape]];
    cable_candidate c;
    c.from = solder_node(g.start_of, a.from);
    c.to = solder_node(g.end_of, a.to);
    if (g.is_hole[a.from] != 0) c.holes.push_back(g.pos[a.from]);
    lay(c, g, a);
    return c;
}

std::vector<cable_candidate> cable_candidates(const cable_graph& g, int face, int a, int b, const params& p)
{
    std::vector<cable_candidate> out;
    for (cable_path& c : cable_paths(g, face, a, b, p.cableCandidates, p)) out.push_back(std::move(c.cable));
    return out;
}

std::vector<cable_path> cable_paths(const cable_graph& g, int face, int a, int b, int want, const params& p, const shape_set* closed)
{
    std::vector<cable_path> out;
    std::vector<double>& to_goal = g.to_goal[b];
    if (to_goal.empty()) to_goal = costs_to(g, g.end_of[b]);
    wear worn{{}, std::vector<double>(g.pos.size(), 0.0)};
    want = std::max(1, want);
    for (int turn = 0; turn < search_turns * want && static_cast<int>(out.size()) < want; ++turn) {
        const std::vector<int> path = shortest(g, g.start_of[a], g.end_of[b], worn, to_goal, closed);
        if (path.empty()) break;
        std::vector<int> shapes;
        cable_candidate c;
        c.face = face;
        c.from = g.solder_node[a];
        c.to = g.solder_node[b];
        for (const int i : path) {
            const cable_graph::arc& arc = g.arcs[i];
            lay(c, g, arc);
            shapes.push_back(g.steps[i].shape);
            worn.arcs.push_back({i, arc_wear * g.steps[i].cost});
            if (g.is_hole[arc.to] != 0) worn.holes[arc.to] += p.wHole;
        }
        if (static_cast<int>(c.holes.size()) > p.maxCableHoles || !holes_spaced(c.holes, p) || touches_itself(c, p)) continue;
        if (std::any_of(out.begin(), out.end(), [&](const cable_path& o) { return o.cable.holes == c.holes; })) continue;
        out.push_back({std::move(c), std::move(shapes)});
    }
    return out;
}

}  // namespace chitos
