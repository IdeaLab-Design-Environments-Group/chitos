#include "engine/export.hpp"

#include "design/design.hpp"
#include "routing/cables.hpp"
#include "threading/threading.hpp"

#include <algorithm>
#include <map>
#include <set>

namespace chitos {

NLOHMANN_JSON_SERIALIZE_ENUM(side_kind, {{side_kind::boundary, "boundary"}, {side_kind::hinge, "hinge"}, {side_kind::seam, "seam"}})
NLOHMANN_JSON_SERIALIZE_ENUM(layer_side, {{layer_side::none, nullptr}, {layer_side::top, "top"}, {layer_side::bottom, "bottom"}})
NLOHMANN_JSON_SERIALIZE_ENUM(edge_kind,
                             {{edge_kind::run, "run"}, {edge_kind::through, "through"}, {edge_kind::pogo, "pogo"}, {edge_kind::pad, "pad"}})

namespace {

using nlohmann::json;

json anchor(int face, const vec2& pos) { return {{"face", face}, {"pos", pos}}; }
json net_or_null(int net, const std::vector<terminal_set>& t) { return net < 0 ? json(nullptr) : json(t[net].net); }

template <typename Items, typename ToJson>
json list_of(const Items& items, ToJson to_json)
{
    json out = json::array();
    for (const auto& item : items) out.push_back(to_json(item));
    return out;
}

json face_json(const net& n, const face& f)
{
    const std::vector<double> gaps = side_gaps(n, f.id);
    json sides = json::array();
    for (std::size_t k = 0; k < f.sides.size(); ++k)
        sides.push_back({{"kind", f.sides[k].kind},
                         {"partnerFace", f.sides[k].partner_face},
                         {"partnerSide", f.sides[k].partner_side},
                         {"gap", gaps[k]}});
    json hinge = nullptr;
    if (f.hinge_side) {
        const int s = *f.hinge_side;
        hinge = {{"side", s}, {"a", f.flat[s]}, {"b", f.flat[(s + 1) % f.corners()]}, {"foldAngle", f.fold_angle}};
    }
    return {{"id", f.id},
            {"sheet", f.sheet},
            {"parent", f.parent},
            {"flat", f.flat},
            {"plate", printed_tile(n, f.id)},
            {"folded", f.folded},
            {"rotation", {vec3{f.rotation.row(0)}, vec3{f.rotation.row(1)}, vec3{f.rotation.row(2)}}},
            {"offset", f.offset},
            {"sides", sides},
            {"hinge", hinge}};
}

json faces_json(const net& n)
{
    return list_of(n.faces, [&](const face& f) { return face_json(n, f); });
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
    return list_of(s.routes, [&](const net_route& r) {
        double length = 0;
        for (const int i : r.edges) length += g.edges[i].length;
        const json segments = list_of(r.edges, [&](int i) -> json {
            const edge& e = g.edges[i];
            const node& a = g.nodes[e.a];
            const node& b = g.nodes[e.b];
            return {{"kind", e.kind}, {"side", e.side}, {"a", anchor(a.face, a.pos)}, {"b", anchor(b.face, b.pos)}};
        });
        return json{{"name", r.net}, {"length", length}, {"holePaths", hole_paths(g, r.edges)}, {"segments", segments}};
    });
}

json threading_json(const solution& s)
{
    const routing_graph& g = s.b.graph;
    const auto step_json = [&](const thread_step& st) -> json {
        const node& at = g.nodes[st.node];
        return {{"action", action_name(st.action)},
                {"label", at.label},
                {"at", anchor(at.face, at.pos)},
                {"side", st.side},
                {"length", st.length}};
    };
    json out = json::array();
    for (std::size_t n = 0; n < s.routes.size(); ++n) {
        const net_plan plan = plan_threading(g, s.b.terminals[n], s.routes[n]);
        const json cables = list_of(plan.cables, [&](const cable_plan& c) -> json {
            return {{"length", c.length}, {"steps", list_of(c.steps, step_json)}};
        });
        out.push_back({{"net", plan.net}, {"cables", cables}});
    }
    return out;
}

json verification_json(const verification& v)
{
    const json nets = list_of(v.nets, [](const net_check& c) -> json {
        return {{"name", c.net}, {"terminals", c.terminals}, {"reached", c.reached}, {"connected", c.connected}};
    });
    return {{"ok", v.ok}, {"nets", nets}, {"shorts", v.shorts}, {"messages", v.messages}};
}

json holes_json(const solution& s, const std::vector<int>& used)
{
    json out = json::array();
    for (const hole_site& h : s.b.holes) {
        const int net = std::max(used[h.top_node], used[h.bottom_node]);
        out.push_back({{"id", out.size()},
                       {"face", h.face},
                       {"pos", h.pos},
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
                       {"pos3d", q.meet},
                       {"base3d", q.base},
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
                       {"male", {{"face", c.pin_face}, {"pos", c.male_centre}, {"dir", c.male_dir}}},
                       {"female", {{"face", c.pad_face}, {"pos", c.female_centre}, {"dir", c.female_dir}}},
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
    return list_of(b.parts, [&](const part& q) {
        const json pads = list_of(q.pads, [&](const part_pad& pad) -> json {
            return {{"name", pad.name},
                    {"net", net_or_null(pad.net, b.terminals)},
                    {"pos", pad.pos},
                    {"size", pad.size},
                    {"round", pad.round},
                    {"side", pad.side}};
        });
        json one = {{"id", q.id},
                    {"footprint", q.footprint},
                    {"face", q.face},
                    {"pos", q.pos},
                    {"axis", q.axis},
                    {"body", q.size},
                    {"bodyCentre", q.centre},
                    {"pads", pads}};
        if (q.cell) one["cell"] = {{"pos", q.pos}, {"radius", *q.cell}};
        return one;
    });
}

}  // namespace

json surface_json(const json& input)
{
    const tile_surface surface = make_tiles(parse_mesh(input), parse_tile_options(input));
    const json tiles = list_of(surface.tiles, [](const pattern_tile& t) -> json { return {{"flat", t.flat}, {"folded", t.folded}}; });
    return {{"tiles", tiles}, {"notes", surface.notes}};
}

json net_json(const net& n)
{
    return {{"version", 1}, {"faces", faces_json(n)}, {"joints", joints_json(n, {})}};
}

json pattern_json(const json& input) { return net_json(net_from_pattern(parse_pattern(input))); }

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
