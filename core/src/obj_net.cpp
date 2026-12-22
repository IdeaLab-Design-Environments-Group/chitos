#include "chitos/mesh.hpp"
#include "chitos/net.hpp"

#include <algorithm>
#include <fstream>
#include <sstream>
#include <stdexcept>
#include <utility>

namespace chitos {

namespace {

[[noreturn]] void fail(const std::string& path, int line, const std::string& what)
{
    throw std::runtime_error{path + ":" + std::to_string(line) + ": " + what};
}

// One f token: v, v/vt, v//vn or v/vt/vn, 1-based or negative from the end.
int vertex_index(const std::string& token, int vertex_count, const std::string& path, int line)
{
    const std::string head = token.substr(0, token.find('/'));
    std::size_t used = 0;
    int i = 0;
    try {
        i = std::stoi(head, &used);
    } catch (const std::exception&) {
        fail(path, line, "bad vertex index '" + token + "'");
    }
    if (used != head.size()) fail(path, line, "bad vertex index '" + token + "'");
    const int k = i < 0 ? vertex_count + i : i - 1;
    if (i == 0 || k < 0 || k >= vertex_count) fail(path, line, "vertex index out of range '" + token + "'");
    return k;
}

mesh read_obj(const std::string& path, double scale)
{
    std::ifstream in{path};
    if (!in) throw std::runtime_error{"cannot read " + path};
    mesh m;
    std::string text;
    for (int line = 1; std::getline(in, text); ++line) {
        std::istringstream row{text};
        std::string tag;
        if (!(row >> tag)) continue;
        if (tag == "v") {
            vec3 p;
            if (!(row >> p.x() >> p.y() >> p.z())) fail(path, line, "bad vertex");
            m.vertices.push_back(p * scale);
        } else if (tag == "f") {
            std::vector<int> f;
            for (std::string token; row >> token;)
                f.push_back(vertex_index(token, static_cast<int>(m.vertices.size()), path, line));
            if (f.size() < 3) fail(path, line, "face needs at least three corners");
            m.faces.push_back(std::move(f));
        }
    }
    if (m.faces.empty()) throw std::runtime_error{path + ": no faces"};
    return m;
}

}  // namespace

net load_obj_net(const std::string& path, double scale)
{
    if (!(scale > 0)) throw std::runtime_error{"scale must be positive"};
    net n = unfold(read_obj(path, scale));
    for (const face& f : n.faces)
        for (const face_side& s : f.sides)
            if (s.kind == side_kind::boundary) throw std::runtime_error{path + ": mesh is not closed"};
    return n;
}

tile_net make_tiles(const mesh& m, const tile_options& o)
{
    mesh scaled = m;
    double longest = 0;
    for (const std::vector<int>& f : m.faces)
        for (std::size_t k = 0; k < f.size(); ++k)
            longest = std::max(longest, (m.vertices[f[(k + 1) % f.size()]] - m.vertices[f[k]]).norm());
    if (!(longest > 0)) throw std::runtime_error{"mesh has no edges"};
    for (vec3& v : scaled.vertices) v *= o.longest_edge / longest;
    return {unfold(scaled), {}};
}

}  // namespace chitos
