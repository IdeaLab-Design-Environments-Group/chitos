#include <fstream>
#include <sstream>
#include <stdexcept>

#include "chitos/mesh.hpp"
#include "mesh_fixtures.hpp"

namespace chitos::fixtures {

net load_obj_net(const std::string& path, double scale)
{
    std::ifstream in{path};
    if (!in) throw std::runtime_error{"cannot read " + path};
    mesh m;
    for (std::string text; std::getline(in, text);) {
        std::istringstream row{text};
        std::string tag;
        row >> tag;
        if (tag == "v") {
            vec3 p;
            row >> p.x() >> p.y() >> p.z();
            m.vertices.push_back(p * scale);
        } else if (tag == "f") {
            m.faces.emplace_back();
            for (std::string corner; row >> corner;) m.faces.back().push_back(std::stoi(corner) - 1);
        }
    }
    return unfold(m);
}

}  // namespace chitos::fixtures
