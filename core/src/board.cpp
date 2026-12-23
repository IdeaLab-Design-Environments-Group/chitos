#include "chitos/board.hpp"

#include "chitos/overlap.hpp"

#include <algorithm>
#include <cmath>
#include <map>
#include <set>
#include <sstream>
#include <utility>

namespace chitos {

namespace {

constexpr double area_tol = 1e-4;  // mm2, below clipping noise

std::string millimetres(double v)
{
    std::ostringstream out;
    out.precision(3);
    out << v << " mm";
    return out.str();
}

std::string pad_label(const part& pt, const part_pad& pad) { return pt.id + " pad " + pad.name; }

// Under the part, so that a cable gets to it only through a hole in the tile.
bool needs_hole(const part_pad& pad) { return pad.out.isZero() && !pad.leg; }

// A small pad holds the cable in and the cable out; a longer one as many as lie side by side on it.
int pad_cable_limit(const part_pad& pad, const params& p)
{
    // one cable fits through a hole
    if (pad.out.isZero()) return 1;
    constexpr int in_and_out = 2;
    return std::clamp(static_cast<int>(pad.size.maxCoeff() / p.cableDiameter), in_and_out,
                      std::max(in_and_out, p.maxPadCables));
}

part place_part(const design_part& in, const footprint_info& fp)
{
    part pt;
    pt.id = in.id;
    pt.footprint = fp.name;
    pt.face = in.tile;
    pt.pos = in.pos;
    const double turn = in.rot * M_PI / 180;
    pt.axis = {std::cos(turn), std::sin(turn)};
    pt.size = fp.size;
    pt.cell = fp.cell;
    const vec2 across(-pt.axis.y(), pt.axis.x());
    const auto turned = [&](const vec2& v) -> vec2 { return pt.axis * v.x() + across * v.y(); };
    pt.centre = pt.pos + turned(fp.centre);
    for (const vec2& c : fp.courtyard) pt.courtyard.push_back(pt.pos + turned(c));
    for (const vec2& c : fp.body) pt.body.push_back(pt.pos + turned(c));
    for (const footprint_pad& pad : fp.pads) {
        part_pad q;
        q.name = pad.name;
        q.pos = pt.pos + turned(pad.pos);
        q.size = pad.size;
        q.out = turned(pad.out);
        q.round = pad.round;
        q.leg = pad.leg;
        // a leg pokes through the tile; a pad under the part is reached through it
        q.side = pad.leg || pad.covered ? layer_side::bottom : layer_side::top;
        pt.pads.push_back(std::move(q));
    }
    return pt;
}

void check_on_tile(const part& pt, const net& net)
{
    if (pt.face < 0 || pt.face >= static_cast<int>(net.faces.size()))
        throw design_error{pt.id + " is on tile " + std::to_string(pt.face) + ", but there are only " +
                           std::to_string(net.faces.size()) + " tiles"};
    const polygon& tile = net.faces[pt.face].flat;
    const auto off = [&](const polygon& ring) { return area({{ring}, {}}) - shared_area(ring, tile) > area_tol; };
    const std::string over = " reaches over the edge of tile " + std::to_string(pt.face);
    for (const part_pad& pad : pt.pads)
        if (off(pad_outline(pt, pad))) throw design_error{pad_label(pt, pad) + over};
    if (off(pt.body)) throw design_error{pt.id + over};
    if (pt.cell && off(circle_polygon(pt.pos, *pt.cell))) throw design_error{pt.id + "'s cell" + over};
}

void check_overlaps(const std::vector<part>& parts)
{
    const auto rings = [](const part& pt) {
        std::vector<polygon> out{pt.courtyard};
        if (pt.cell) out.push_back(circle_polygon(pt.pos, *pt.cell));
        return out;
    };
    for (std::size_t i = 0; i < parts.size(); ++i)
        for (std::size_t j = i + 1; j < parts.size(); ++j) {
            if (parts[i].face != parts[j].face) continue;
            for (const polygon& a : rings(parts[i]))
                for (const polygon& b : rings(parts[j]))
                    if (shared_area(a, b) > area_tol) throw design_error{parts[i].id + " and " + parts[j].id + " overlap"};
        }
}

// Two nets' cables end side by side on neighbouring pads, so the pads stand at least that far apart.
void check_solder_room(const std::vector<part>& parts, const params& p)
{
    struct end {
        const part* pt;
        const part_pad* pad;
    };
    std::vector<end> ends;
    for (const part& pt : parts)
        for (const part_pad& pad : pt.pads)
            if (pad.wired) ends.push_back({&pt, &pad});
    for (std::size_t i = 0; i < ends.size(); ++i)
        for (std::size_t j = i + 1; j < ends.size(); ++j) {
            const auto& [a, pa] = ends[i];
            const auto& [b, pb] = ends[j];
            if (a->face != b->face || pa->side != pb->side || pa->net == pb->net) continue;
            const double apart = (pa->pos - pb->pos).norm();
            if (apart < strip_touch_fraction * p.cableDiameter)
                throw design_error{pad_label(*a, *pa) + " and " + pad_label(*b, *pb) + " are " + millimetres(apart) +
                                   " apart, too close to solder a " + millimetres(p.cableDiameter) + " cable to each"};
        }
}

// Puts each listed pad on its net and marks the ones that need a cable.
void assign_nets(std::vector<part>& parts, const design& d)
{
    std::vector<std::set<std::pair<std::string, std::string>>> pins(d.nets.size());
    for (const design_pad& in : d.pads) {
        part& pt = *std::find_if(parts.begin(), parts.end(), [&](const part& q) { return q.id == in.part; });
        const int net = static_cast<int>(std::find(d.nets.begin(), d.nets.end(), in.net) - d.nets.begin());
        bool found = false;
        for (part_pad& pad : pt.pads)
            if (pad.name == in.pad) {
                pad.net = net;
                found = true;
            }
        if (!found) throw design_error{pt.id + " (" + pt.footprint + ") has no pad " + in.pad};
        pins[net].insert({in.part, in.pad});
    }
    for (part& pt : parts)
        for (part_pad& pad : pt.pads) pad.wired = pad.net >= 0 && pins[pad.net].size() > 1;
}

int add_node(board& b, node_kind kind, int face, layer_side side, const vec2& pos, int resource, int source = -1)
{
    node n;
    n.kind = kind;
    n.face = face;
    n.side = side;
    n.pos = pos;
    n.folded = b.net.faces[face].to_folded(pos);
    n.resource = resource;
    n.source_id = source;
    b.graph.nodes.push_back(std::move(n));
    return static_cast<int>(b.graph.nodes.size()) - 1;
}

// Pins per joint: what the design asks for, or else enough for every net that crosses between tiles, if they fit.
void size_connectors(board& b, const std::vector<std::optional<int>>& chosen)
{
    const int nets = std::max(min_connector_pins, crossing_nets(b.parts));
    b.params.pogoPins.clear();
    const std::vector<joint> joints = net_joints(b.net);
    for (std::size_t j = 0; j < joints.size(); ++j) {
        const bool open = j >= chosen.size() || !chosen[j];
        b.pins_open.push_back(open ? 1 : 0);
        b.params.pogoPins.push_back(open ? std::clamp(max_pins(b.net, joints[j], b.params), min_connector_pins, nets) : *chosen[j]);
    }
    // a surface of one tile has no joints, but the list may not be empty
    if (joints.empty()) b.params.pogoPins.push_back(min_connector_pins);
}

// Each pin and pad has a tail through the tile; its cable is soldered to the tail on top.
void add_pogos(board& b)
{
    const std::vector<joint> joints = net_joints(b.net);
    for (int i = 0; i < static_cast<int>(b.pogos.size()); ++i) {
        const pogo_pair& q = b.pogos[i];
        const std::string label = joint_label(joints, q.seam) + " pin " + std::to_string(q.index + 1);
        const auto add_end = [&](int face, const vec2& pos, const char* end) {
            const int v = add_node(b, node_kind::pogo_end, face, layer_side::top, pos, b.graph.resource_count++, i);
            b.graph.nodes[v].label = label + end;
            return v;
        };
        const int pin = add_end(q.pin_face, q.pin, " (male)");
        const int pad = add_end(q.pad_face, q.pad, " (female)");
        edge e{pin, pad, edge_kind::pogo, layer_side::none, 0};
        e.group = q.connector;
        b.graph.edges.push_back(e);
        b.pogo_pin_nodes.push_back(pin);
        b.pogo_pad_nodes.push_back(pad);
    }
    place_contacts(b);
}

void add_pads(board& b)
{
    for (part& pt : b.parts) {
        std::map<std::string, int> pin;  // resource per pad name
        for (const part_pad& pad : pt.pads) {
            // unnamed pads are only mechanical
            auto it = pin.find(pad.name);
            if (it == pin.end() || pad.name.empty()) it = pin.insert_or_assign(pad.name, b.graph.resource_count++).first;
            pt.pad_nodes.emplace_back();
            for (const vec2& at : pad_landings(pt, pad, b.params)) {
                const int v = add_node(b, node_kind::pad, pt.face, pad.side, at, it->second);
                b.graph.nodes[v].cable_limit = pad_cable_limit(pad, b.params);
                b.graph.nodes[v].drilled = needs_hole(pad);
                b.graph.nodes[v].label = pad_label(pt, pad);
                pt.pad_nodes.back().push_back(v);
            }
        }
    }
    // a cell's pads first, so that each net's tree grows out of the battery
    for (const bool cell : {true, false})
        for (const part& pt : b.parts)
            for (std::size_t i = 0; i < pt.pads.size(); ++i)
                if (pt.pads[i].net >= 0 && pt.cell.has_value() == cell)
                    for (const int v : pt.pad_nodes[i]) b.terminals[pt.pads[i].net].nodes.push_back(v);
}

// A connector's tails come out on top and its housing lies underneath; no part may be in the way of either.
int blocker_of(const board& b, const pogo_connector& c)
{
    const double rim = b.params.hole_diameter() / 2;
    for (std::size_t i = 0; i < b.parts.size(); ++i) {
        const part& pt = b.parts[i];
        const polygon keep_out = grown(pt.courtyard, rim);
        for (const int q : c.pairs) {
            const pogo_pair& pair = b.pogos[q];
            if ((pair.pin_face == pt.face && contains(keep_out, pair.pin)) ||
                (pair.pad_face == pt.face && contains(keep_out, pair.pad)))
                return static_cast<int>(i);
        }
        for (std::size_t k = 0; k < pt.pads.size(); ++k) {
            if (pt.pads[k].side != layer_side::bottom || (!pt.pads[k].leg && !pt.pads[k].wired)) continue;
            for (const int v : pt.pad_nodes[k])
                if (pogo_covers(c, pt.face, b.graph.nodes[v].pos, rim, b.params)) return static_cast<int>(i);
        }
    }
    return -1;
}

// The candidate connectors of params::pogoPins, and the graph of their contacts and the parts' pads.
void add_connectors(board& b)
{
    pogo_set pogo = pogo_candidates(b.net, b.params);
    b.connectors = std::move(pogo.connectors);
    b.pogos = std::move(pogo.pairs);
    add_pogos(b);
    add_pads(b);
    for (const pogo_connector& c : b.connectors) b.connector_blocker.push_back(blocker_of(b, c));
}

}  // namespace

std::vector<vec2> pad_landings(const part& pt, const part_pad& pad, const params& p)
{
    const bool along = pad.size.x() >= pad.size.y();
    const double apart = p.wire_pitch();
    if (!needs_hole(pad) || pad.size.maxCoeff() < apart + p.hole_diameter() || pad.size.minCoeff() < p.hole_diameter()) return {pad.pos};
    const vec2 step = apart / 2 * (along ? pt.axis : vec2(-pt.axis.y(), pt.axis.x()));
    return {pad.pos - step, pad.pos + step};
}

polygon pad_outline(const part& pt, const part_pad& pad)
{
    if (pad.round) return circle_polygon(pad.pos, pad.size.x() / 2);
    const vec2 u = pt.axis * (pad.size.x() / 2);
    const vec2 v = vec2(-pt.axis.y(), pt.axis.x()) * (pad.size.y() / 2);
    return {pad.pos - u - v, pad.pos + u - v, pad.pos + u + v, pad.pos - u + v};
}

vec3 pin_tip(const net& net, const pogo_pair& q, double reach)
{
    const joint j = net_joints(net)[q.seam];
    const face& f = net.faces[q.pin_face];
    const int side = j.face_a == q.pin_face ? j.side_a : j.side_b;
    const vec2 along = (f.side_point(side, 1) - f.side_point(side, 0)).normalized();
    const vec2 in(-along.y(), along.x());
    // the riser tilts the pin towards the joint so that it stands square on the pad tile
    const double angle = dihedral_angle(net, j);
    const vec2 foot = q.pin - in * (q.lead + reach * std::sin(angle));
    return f.rotation * vec3{foot.x(), foot.y(), -(q.riser + reach * std::cos(angle))} + f.offset;
}

void place_contacts(board& b)
{
    for (std::size_t i = 0; i < b.pogos.size(); ++i) {
        const pogo_pair& q = b.pogos[i];
        b.graph.nodes[b.pogo_pin_nodes[i]].folded = pin_tip(b.net, q, b.connectors[q.connector].standoff + b.params.pogoMaleHeight);
        b.graph.nodes[b.pogo_pad_nodes[i]].folded = b.net.faces[q.pad_face].to_folded(q.pad);
    }
}

std::string joint_label(const std::vector<joint>& joints, int j)
{
    int number = 0;
    for (int i = 0; i <= j; ++i) number += joints[i].hinge == joints[j].hinge ? 1 : 0;
    return (joints[j].hinge ? "hinge " : "seam ") + std::to_string(number);
}

int crossing_nets(const std::vector<part>& parts)
{
    std::map<int, std::set<int>> tiles;
    for (const part& pt : parts)
        for (const part_pad& pad : pt.pads)
            if (pad.net >= 0) tiles[pad.net].insert(pt.face);
    return static_cast<int>(std::count_if(tiles.begin(), tiles.end(), [](const auto& t) { return t.second.size() > 1; }));
}

int pin_count(const board& b, const terminal_set& t)
{
    std::set<int> pins;
    for (const int v : t.nodes) pins.insert(b.graph.nodes[v].resource);
    return static_cast<int>(pins.size());
}

board build_board(const design& d, const footprint_texts& footprints)
{
    board b;
    b.params = d.params;
    tile_net tiles = d.pattern.empty() ? make_tiles(d.mesh, d.tiles) : tile_net{net_from_pattern(d.pattern), {}};
    b.net = std::move(tiles.net);
    b.notes = std::move(tiles.notes);

    std::map<std::string, footprint_info> parsed;
    for (const design_part& in : d.parts) {
        const auto text = footprints.find(in.footprint);
        if (text == footprints.end()) throw design_error{in.id + " uses footprint " + in.footprint + ", which is not in the library"};
        if (!parsed.count(in.footprint)) parsed.emplace(in.footprint, parse_footprint(text->first, text->second));
        b.parts.push_back(place_part(in, parsed.at(in.footprint)));
        check_on_tile(b.parts.back(), b.net);
    }
    check_overlaps(b.parts);
    assign_nets(b.parts, d);
    check_solder_room(b.parts, b.params);
    for (const std::string& name : d.nets) b.terminals.push_back({name, {}});

    size_connectors(b, d.joint_pins);
    add_connectors(b);
    return b;
}

std::optional<board> with_fewer_pins(const board& b)
{
    board out;
    out.params = b.params;
    out.net = b.net;
    out.notes = b.notes;
    out.pins_open = b.pins_open;
    out.parts = b.parts;
    for (part& pt : out.parts) pt.pad_nodes.clear();
    for (const terminal_set& t : b.terminals) out.terminals.push_back({t.net, {}});
    for (std::size_t j = 0; j < out.pins_open.size(); ++j)
        if (out.pins_open[j]) out.params.pogoPins[j] = std::max(min_connector_pins, out.params.pogoPins[j] - 1);
    if (out.params.pogoPins == b.params.pogoPins) return std::nullopt;
    add_connectors(out);
    return out;
}

}  // namespace chitos
