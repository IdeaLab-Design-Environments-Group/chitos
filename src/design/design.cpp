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

std::string at(const char* list, std::size_t i) { return std::string{list} + "[" + std::to_string(i) + "]"; }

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
    const json& vertices = list(in, "vertices", "mesh");
    for (std::size_t i = 0; i < vertices.size(); ++i)
        m.vertices.push_back(vector_of<vec3>(vertices[i], at("mesh.vertices", i)));
    const json& faces = list(in, "faces", "mesh");
    for (std::size_t i = 0; i < faces.size(); ++i) {
        const std::string where = at("mesh.faces", i);
        if (!faces[i].is_array() || faces[i].size() < 3) throw design_error{where + " needs at least three corners"};
        std::vector<int> f;
        for (const json& v : faces[i]) {
            f.push_back(whole(v, where));
            if (f.back() < 0 || f.back() >= static_cast<int>(m.vertices.size()))
                throw design_error{where + " uses vertex " + std::to_string(f.back()) + ", which does not exist"};
        }
        m.faces.push_back(std::move(f));
    }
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
    const json& tiles = list(j, "pattern", "design");
    for (std::size_t i = 0; i < tiles.size(); ++i) {
        const std::string where = at("pattern", i);
        const json& flat = list(tiles[i], "flat", where);
        const json& folded = list(tiles[i], "folded", where);
        pattern_tile& t = out.emplace_back();
        for (std::size_t k = 0; k < flat.size(); ++k) t.flat.push_back(vector_of<vec2>(flat[k], where + "." + at("flat", k)));
        for (std::size_t k = 0; k < folded.size(); ++k) t.folded.push_back(vector_of<vec3>(folded[k], where + "." + at("folded", k)));
    }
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
    const json& parts = list(j, "parts", "design");
    for (std::size_t i = 0; i < parts.size(); ++i) {
        const std::string where = at("parts", i);
        design_part p;
        p.id = name(parts[i], "id", where);
        p.footprint = name(parts[i], "footprint", where);
        p.tile = whole(field(parts[i], "tile", where), where + ".tile");
        p.pos = vector_of<vec2>(field(parts[i], "pos", where), where + ".pos");
        p.rot = number(field(parts[i], "rot", where), where + ".rot");
        if (!ids.insert(p.id).second) throw design_error{"two parts are called " + p.id};
        d.parts.push_back(std::move(p));
    }

    std::set<std::string> nets;
    const json& in_nets = list(j, "nets", "design");
    for (std::size_t i = 0; i < in_nets.size(); ++i) {
        d.nets.push_back(name(in_nets[i], "name", at("nets", i)));
        if (!nets.insert(d.nets.back()).second) throw design_error{"two nets are called " + d.nets.back()};
    }

    std::map<std::pair<std::string, std::string>, std::string> net_of;
    const json& pads = list(j, "pads", "design");
    for (std::size_t i = 0; i < pads.size(); ++i) {
        const std::string where = at("pads", i);
        const design_pad p{name(pads[i], "part", where), name(pads[i], "pad", where), name(pads[i], "net", where)};
        if (!ids.count(p.part)) throw design_error{where + ": no part is called " + p.part};
        if (!nets.count(p.net)) throw design_error{where + ": no net is called " + p.net};
        const auto [it, added] = net_of.try_emplace({p.part, p.pad}, p.net);
        if (added) d.pads.push_back(p);
        else if (it->second != p.net)
            throw design_error{p.part + " pad " + p.pad + " is on both " + it->second + " and " + p.net};
    }

    const json& pins = list(j, "jointPins", "design");
    for (std::size_t i = 0; i < pins.size(); ++i) {
        std::optional<int> chosen;
        if (!pins[i].is_null()) {
            chosen = whole(pins[i], at("jointPins", i));
            if (*chosen < min_connector_pins || *chosen > max_connector_pins)
                throw design_error{at("jointPins", i) + " must be 2 to 5"};
        }
        d.joint_pins.push_back(chosen);
    }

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
