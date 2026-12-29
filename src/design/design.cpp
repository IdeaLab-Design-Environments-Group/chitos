#include "design/design.hpp"

#include <map>
#include <set>
#include <utility>

#include <nlohmann/json.hpp>

namespace chitos {

namespace {

using nlohmann::json;

const json& field(const json& j, const char* key, const std::string& where)
{
    if (!j.is_object()) throw design_error{where + " must be an object"};
    const auto it = j.find(key);
    if (it == j.end()) throw design_error{where + " has no \"" + key + "\""};
    return *it;
}

const json& list(const json& j, const char* key, const std::string& where)
{
    const json& v = field(j, key, where);
    if (!v.is_array()) throw design_error{where + "." + key + " must be a list"};
    return v;
}

double number(const json& v, const std::string& where)
{
    if (!v.is_number()) throw design_error{where + " must be a number"};
    return v.get<double>();
}

int whole(const json& v, const std::string& where)
{
    if (!v.is_number_integer()) throw design_error{where + " must be a whole number"};
    return v.get<int>();
}

std::string name(const json& j, const char* key, const std::string& where)
{
    const json& v = field(j, key, where);
    if (!v.is_string() || v.get<std::string>().empty()) throw design_error{where + "." + key + " must be a name"};
    return v.get<std::string>();
}

// Calls visit(item, where) for each item of a list, where being such as parts[3].
template <typename Visit>
void each(const json& items, const std::string& where, Visit visit)
{
    for (std::size_t i = 0; i < items.size(); ++i) visit(items[i], where + "[" + std::to_string(i) + "]");
}

template <typename Vector>
Vector vector_of(const json& v, const std::string& where)
{
    Vector out;
    if (!v.is_array() || static_cast<Eigen::Index>(v.size()) != out.size())
        throw design_error{where + " must be " + std::to_string(out.size()) + " numbers"};
    for (Eigen::Index i = 0; i < out.size(); ++i) out[i] = number(v[static_cast<std::size_t>(i)], where);
    return out;
}

}  // namespace

mesh parse_mesh(const json& j)
{
    const json& in = field(j, "mesh", "design");
    mesh m;
    each(list(in, "vertices", "mesh"), "mesh.vertices",
         [&](const json& v, const std::string& where) { m.vertices.push_back(vector_of<vec3>(v, where)); });
    each(list(in, "faces", "mesh"), "mesh.faces", [&](const json& f, const std::string& where) {
        if (!f.is_array() || f.size() < 3) throw design_error{where + " needs at least three corners"};
        std::vector<int>& face = m.faces.emplace_back();
        for (const json& v : f) {
            face.push_back(whole(v, where));
            if (face.back() < 0 || face.back() >= static_cast<int>(m.vertices.size()))
                throw design_error{where + " uses vertex " + std::to_string(face.back()) + ", which does not exist"};
        }
    });
    if (m.faces.empty()) throw design_error{"mesh has no faces"};
    return m;
}

tile_options parse_tile_options(const json& j)
{
    tile_options o;
    o.longest_edge = number(field(j, "longestEdge", "design"), "longestEdge");
    if (!(o.longest_edge > 0)) throw design_error{"longestEdge must be positive"};
    o.max_tiles = whole(field(j, "maxTiles", "design"), "maxTiles");
    if (o.max_tiles < 1) throw design_error{"maxTiles must be at least 1"};
    return o;
}

std::vector<pattern_tile> parse_pattern(const json& j)
{
    std::vector<pattern_tile> out;
    each(list(j, "pattern", "design"), "pattern", [&](const json& tile, const std::string& where) {
        pattern_tile& t = out.emplace_back();
        each(list(tile, "flat", where), where + ".flat",
             [&](const json& p, const std::string& at) { t.flat.push_back(vector_of<vec2>(p, at)); });
        each(list(tile, "folded", where), where + ".folded",
             [&](const json& p, const std::string& at) { t.folded.push_back(vector_of<vec3>(p, at)); });
    });
    if (out.empty()) throw design_error{"pattern has no tiles"};
    return out;
}

design parse_design(const json& j)
{
    if (whole(field(j, "version", "design"), "version") != 1) throw design_error{"only design version 1 can be read"};
    design d;
    if (!j.contains("pattern")) throw design_error{"design has no pattern, open it in the app and save it again"};
    d.pattern = parse_pattern(j);

    std::set<std::string> ids;
    each(list(j, "parts", "design"), "parts", [&](const json& part, const std::string& where) {
        const design_part p{name(part, "id", where), name(part, "footprint", where), whole(field(part, "tile", where), where + ".tile"),
                            vector_of<vec2>(field(part, "pos", where), where + ".pos"), number(field(part, "rot", where), where + ".rot")};
        if (!ids.insert(p.id).second) throw design_error{"two parts are called " + p.id};
        d.parts.push_back(p);
    });

    std::set<std::string> nets;
    each(list(j, "nets", "design"), "nets", [&](const json& net, const std::string& where) {
        d.nets.push_back(name(net, "name", where));
        if (!nets.insert(d.nets.back()).second) throw design_error{"two nets are called " + d.nets.back()};
    });

    std::map<std::pair<std::string, std::string>, std::string> net_of;
    each(list(j, "pads", "design"), "pads", [&](const json& pad, const std::string& where) {
        const design_pad p{name(pad, "part", where), name(pad, "pad", where), name(pad, "net", where)};
        if (!ids.count(p.part)) throw design_error{where + ": no part is called " + p.part};
        if (!nets.count(p.net)) throw design_error{where + ": no net is called " + p.net};
        const auto [it, added] = net_of.try_emplace({p.part, p.pad}, p.net);
        if (added) d.pads.push_back(p);
        else if (it->second != p.net)
            throw design_error{p.part + " pad " + p.pad + " is on both " + it->second + " and " + p.net};
    });

    each(list(j, "jointPins", "design"), "jointPins", [&](const json& pins, const std::string& where) {
        std::optional<int>& chosen = d.joint_pins.emplace_back();
        if (pins.is_null()) return;
        chosen = whole(pins, where);
        if (*chosen < min_connector_pins || *chosen > max_connector_pins) throw design_error{where + " must be 2 to 5"};
    });

    if (const auto it = j.find("params"); it != j.end()) {
        if (!it->is_object()) throw design_error{"params must be an object"};
        for (const auto& [key, v] : it->items()) (void)number(v, "params." + key);
        try {
            it->get_to(d.params);
        } catch (const std::exception& e) {
            throw design_error{std::string{"params: "} + e.what()};
        }
    }
    return d;
}

}  // namespace chitos
