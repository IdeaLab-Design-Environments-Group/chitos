#include "engine/export.hpp"

#include "routing/cables.hpp"
#include "threading/threading.hpp"

#include <algorithm>
#include <map>
#include <set>
#include <string>

namespace chitos {

namespace {

using nlohmann::json;

json pt(const vec2& p) { return json::array({p.x(), p.y()}); }
json pt(const vec3& p) { return json::array({p.x(), p.y(), p.z()}); }
json anchor(int face, const vec2& pos) { return {{"face", face}, {"pos", pt(pos)}}; }
json net_or_null(int net, const std::vector<terminal_set>& t) { return net < 0 ? json(nullptr) : json(t[net].net); }

const char* side_name(layer_side s)
{
    return s == layer_side::top ? "top" : "bottom";
}

const char* kind_name(edge_kind k)
{
    switch (k) {
    case edge_kind::run: return "run";
    case edge_kind::through: return "through";
    case edge_kind::pogo: return "pogo";
    case edge_kind::pad: return "pad";
    }
    return "run";
}

const char* side_kind_name(side_kind k)
{
    switch (k) {
    case side_kind::hinge: return "hinge";
    case side_kind::seam: return "seam";
    case side_kind::boundary: return "boundary";
    }
    return "boundary";
}

json face_json(const net& n, const face& f)
{
    const std::vector<double> gaps = side_gaps(n, f.id);
    json rot = json::array();
    for (int r = 0; r < 3; ++r) rot.push_back({f.rotation(r, 0), f.rotation(r, 1), f.rotation(r, 2)});
    json sides = json::array();
    for (std::size_t k = 0; k < f.sides.size(); ++k)
        sides.push_back({{"kind", side_kind_name(f.sides[k].kind)},
                         {"partnerFace", f.sides[k].partner_face},
                         {"partnerSide", f.sides[k].partner_side},
                         {"gap", gaps[k]}});
    json hinge = nullptr;
    if (f.hinge_side) {
        const int s = *f.hinge_side;
        hinge = {{"side", s}, {"a", pt(f.flat[s])}, {"b", pt(f.flat[(s + 1) % f.corners()])}, {"foldAngle", f.fold_angle}};
    }
    json flat = json::array();
    for (const vec2& p : f.flat) flat.push_back(pt(p));
    json plate = json::array();
    for (const vec2& p : printed_tile(n, f.id)) plate.push_back(pt(p));
    json folded = json::array();
    for (const vec3& p : f.folded) folded.push_back(pt(p));
    return {{"id", f.id},
            {"sheet", f.sheet},
            {"parent", f.parent},
            {"flat", flat},
            {"plate", plate},
            {"folded", folded},
            {"rotation", rot},
            {"offset", pt(f.offset)},
            {"sides", sides},
            {"hinge", hinge}};
}

json faces_json(const net& n)
{
    json out = json::array();
    for (const face& f : n.faces) out.push_back(face_json(n, f));
    return out;
}

json joints_json(const net& n, const params& p)
{
    json out = json::array();
    const std::vector<joint> joints = net_joints(n);
    for (const joint& j : joints)
        out.push_back({{"id", out.size()},
                       {"name", joint_label(joints, static_cast<int>(out.size()))},
                       {"faceA", j.face_a},
                       {"sideA", j.side_a},
                       {"faceB", j.face_b},
                       {"sideB", j.side_b},
                       {"hinge", j.hinge},
                       {"length", n.faces[j.face_a].side_length(j.side_a)},
                       {"dihedral", dihedral_angle(n, j)},
                       {"maxPins", max_pins(n, j, p)}});
    return out;
}

// Which net uses each node: -1 if none.
std::vector<int> node_nets(const solution& s)
{
    std::vector<int> out(s.b.graph.nodes.size(), -1);
    for (int n = 0; n < static_cast<int>(s.routes.size()); ++n)
        for (const int e : s.routes[n].edges) out[s.b.graph.edges[e].a] = out[s.b.graph.edges[e].b] = n;
    return out;
}

// The net's tree split into chains between pads, branch points and leaves; each chain lists its
// holes in the order the cable passes them.
json hole_paths(const routing_graph& g, const std::vector<int>& edges)
{
    std::map<int, std::vector<int>> incident;  // node -> used edges
    for (const int i : edges) {
        incident[g.edges[i].a].push_back(i);
        incident[g.edges[i].b].push_back(i);
    }
    const auto is_stop = [&](int v) {
        return incident[v].size() != 2 || g.nodes[v].kind == node_kind::pad;
    };
    const auto in_hole = [&](int v) { return g.nodes[v].kind == node_kind::hole || g.nodes[v].drilled; };
    std::set<int> walked;
    json out = json::array();
    for (const auto& [start, around] : incident) {
        if (!is_stop(start)) continue;
        for (const int first : around) {
            if (walked.count(first)) continue;
            json path = json::array();
            if (in_hole(start)) path.push_back(g.nodes[start].source_id);
            int v = start;
            int e = first;
            while (true) {
                walked.insert(e);
                v = g.edges[e].a == v ? g.edges[e].b : g.edges[e].a;
                const int hole = g.nodes[v].source_id;
                if (in_hole(v) && (path.empty() || path.back() != hole)) path.push_back(hole);
                if (is_stop(v)) break;
                const auto& next = incident[v];
                e = next[0] == e ? next[1] : next[0];
            }
            if (!path.empty()) out.push_back(path);
        }
    }
    return out;
}

json nets_json(const solution& s)
{
    const routing_graph& g = s.b.graph;
    json out = json::array();
    for (const net_route& r : s.routes) {
        json segs = json::array();
        double length = 0;
        for (const int i : r.edges) {
            const edge& e = g.edges[i];
            const node& a = g.nodes[e.a];
            const node& b = g.nodes[e.b];
            const bool sided = e.side != layer_side::none;
            length += e.length;
            segs.push_back({{"kind", kind_name(e.kind)},
                            {"side", sided ? json(side_name(e.side)) : json(nullptr)},
                            {"a", anchor(a.face, a.pos)},
                            {"b", anchor(b.face, b.pos)}});
        }
        out.push_back({{"name", r.net}, {"length", length}, {"holePaths", hole_paths(g, r.edges)}, {"segments", segs}});
    }
    return out;
}

json threading_json(const solution& s)
{
    const routing_graph& g = s.b.graph;
    json out = json::array();
    for (std::size_t n = 0; n < s.routes.size(); ++n) {
        const net_plan plan = plan_threading(g, s.b.terminals[n], s.routes[n]);
        json cables = json::array();
        for (const cable_plan& c : plan.cables) {
            json steps = json::array();
            for (const thread_step& st : c.steps) {
                const node& at = g.nodes[st.node];
                steps.push_back({{"action", action_name(st.action)},
                                 {"label", at.label},
                                 {"at", anchor(at.face, at.pos)},
                                 {"side", st.side == layer_side::none ? json(nullptr) : json(side_name(st.side))},
                                 {"length", st.length}});
            }
            cables.push_back({{"length", c.length}, {"steps", steps}});
        }
        out.push_back({{"net", plan.net}, {"cables", cables}});
    }
    return out;
}

json verification_json(const verification& v)
{
    json nets = json::array();
    for (const net_check& c : v.nets)
        nets.push_back({{"name", c.net}, {"terminals", c.terminals}, {"reached", c.reached}, {"connected", c.connected}});
    return {{"ok", v.ok}, {"nets", nets}, {"shorts", v.shorts}, {"messages", v.messages}};
}

json holes_json(const solution& s, const std::vector<int>& used)
{
    json out = json::array();
    for (const hole_site& h : s.b.holes) {
        const int net = std::max(used[h.top_node], used[h.bottom_node]);
        out.push_back({{"id", out.size()},
                       {"face", h.face},
                       {"pos", pt(h.pos)},
                       {"net", net_or_null(net, s.b.terminals)},
                       {"through", true}});
    }
    return out;
}

json pogos_json(const board& b, const std::vector<int>& used)
{
    json out = json::array();
    for (std::size_t i = 0; i < b.pogos.size(); ++i) {
        const pogo_pair& q = b.pogos[i];
        out.push_back({{"id", i},
                       {"joint", q.seam},
                       {"connector", q.connector},
                       {"index", q.index},
                       {"pin", anchor(q.pin_face, q.pin)},
                       {"pad", anchor(q.pad_face, q.pad)},
                       {"pos3d", pt(q.meet)},
                       {"base3d", pt(q.base)},
                       {"riser", q.riser},
                       {"axisAngle", q.axis_angle},
                       {"net", net_or_null(used[b.pogo_pin_nodes[i]], b.terminals)}});
    }
    return out;
}

json connectors_json(const board& b, const std::vector<int>& used)
{
    const params& p = b.params;
    json out = json::array();
    for (std::size_t i = 0; i < b.connectors.size(); ++i) {
        const pogo_connector& c = b.connectors[i];
        json net_per_pin = json::array();
        for (const int k : c.pairs) net_per_pin.push_back(net_or_null(used[b.pogo_pin_nodes[k]], b.terminals));
        const bool populated = std::any_of(net_per_pin.begin(), net_per_pin.end(), [](const json& n) { return !n.is_null(); });
        out.push_back({{"id", i},
                       {"joint", c.seam},
                       {"pins", c.pins},
                       {"male", {{"face", c.pin_face}, {"pos", pt(c.male_centre)}, {"dir", pt(c.male_dir)}}},
                       {"female", {{"face", c.pad_face}, {"pos", pt(c.female_centre)}, {"dir", pt(c.female_dir)}}},
                       {"length", c.length},
                       {"width", p.pogoHousingWidth},
                       {"femaleLength", c.female_length},
                       {"femaleWidth", p.pogoFemaleWidth},
                       {"maleHeight", p.pogoMaleHeight},
                       {"femaleHeight", p.pogoStandoff},
                       {"magnetDiameter", p.pogoMagnetDiameter},
                       {"magnetOffset", (c.pins - 1) * p.pogoPitch / 2 + p.pogoMagnetOffset},
                       {"standoff", c.standoff},
                       {"pairs", c.pairs},
                       {"pinNets", net_per_pin},
                       {"used", populated}});
    }
    return out;
}

json parts_json(const board& b)
{
    json out = json::array();
    for (const part& q : b.parts) {
        json pads = json::array();
        for (const part_pad& pad : q.pads)
            pads.push_back({{"name", pad.name},
                            {"net", net_or_null(pad.net, b.terminals)},
                            {"pos", pt(pad.pos)},
                            {"size", pt(pad.size)},
                            {"round", pad.round},
                            {"side", side_name(pad.side)}});
        json one = {{"id", q.id},
                    {"footprint", q.footprint},
                    {"face", q.face},
                    {"pos", pt(q.pos)},
                    {"axis", pt(q.axis)},
                    {"body", pt(q.size)},
                    {"bodyCentre", pt(q.centre)},
                    {"pads", pads}};
        if (q.cell) one["cell"] = {{"pos", pt(q.pos)}, {"radius", *q.cell}};
        out.push_back(std::move(one));
    }
    return out;
}

}  // namespace

json surface_json(const tile_surface& surface)
{
    json tiles = json::array();
    for (const pattern_tile& t : surface.tiles) {
        json flat = json::array();
        json folded = json::array();
        for (const vec2& p : t.flat) flat.push_back(pt(p));
        for (const vec3& p : t.folded) folded.push_back(pt(p));
        tiles.push_back({{"flat", flat}, {"folded", folded}});
    }
    return {{"tiles", tiles}, {"notes", surface.notes}};
}

json net_json(const net& n)
{
    return {{"version", 1}, {"faces", faces_json(n)}, {"joints", joints_json(n, {})}};
}

json result_json(const solution& s)
{
    const board& b = s.b;
    const std::vector<int> used = node_nets(s);
    return {{"version", 2},
            {"params", b.params},
            {"faces", faces_json(b.net)},
            {"joints", joints_json(b.net, b.params)},
            {"holes", holes_json(s, used)},
            {"pogoPairs", pogos_json(b, used)},
            {"pogoConnectors", connectors_json(b, used)},
            {"components", parts_json(b)},
            {"nets", nets_json(s)},
            {"threading", threading_json(s)},
            {"verification", verification_json(s.check)},
            {"stats",
             {{"seconds", s.stats.seconds},
              {"gap", s.stats.gap ? json(*s.stats.gap) : json(nullptr)},
              {"objective", s.stats.objective}}}};
}

}  // namespace chitos
