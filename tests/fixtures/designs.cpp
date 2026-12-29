#include "fixtures/designs.hpp"

#include <filesystem>
#include <fstream>
#include <future>
#include <iterator>
#include <map>
#include <stdexcept>

namespace chitos::testing {
namespace {

std::string read_text(const std::filesystem::path& path)
{
    std::ifstream in{path, std::ios::binary};
    if (!in) throw std::runtime_error{"cannot read " + path.string()};
    return {std::istreambuf_iterator<char>{in}, {}};
}

template <typename List, typename Matches>
const typename List::value_type& find_in(const List& items, const std::string& what, Matches matches)
{
    for (const auto& item : items)
        if (matches(item)) return item;
    throw std::out_of_range{"no " + what};
}

}  // namespace

const footprint_texts& fab_library()
{
    static const footprint_texts library = [] {
        footprint_texts out;
        for (const auto& f : std::filesystem::directory_iterator{CHITOS_FOOTPRINT_DIR})
            if (f.path().extension() == ".kicad_mod") out[f.path().stem().string()] = read_text(f.path());
        return out;
    }();
    return library;
}

footprint_info fab_footprint(const std::string& name) { return parse_footprint(name, fab_library().at(name)); }

const footprint_pad& pad_called(const footprint_info& fp, const std::string& name)
{
    return find_in(fp.pads, "pad " + name, [&](const footprint_pad& pad) { return pad.name == name; });
}

nlohmann::json design_json(const std::string& name)
{
    return nlohmann::json::parse(read_text(std::string{CHITOS_TEST_DATA_DIR} + "/" + name + ".design.json"));
}

board design_board(const std::string& name) { return build_board(parse_design(design_json(name)), fab_library()); }

const part& part_called(const board& b, const std::string& id)
{
    return find_in(b.parts, "part " + id, [&](const part& pt) { return pt.id == id; });
}

const part_pad& pad_called(const part& pt, const std::string& name)
{
    return find_in(pt.pads, "pad " + name, [&](const part_pad& pad) { return pad.name == name; });
}

const solution& solved(const std::string& name)
{
    static const std::map<std::string, solution> all = [] {
        std::map<std::string, std::future<solution>> running;
        const std::map<std::string, nlohmann::json> tetra_pins{{"tetra_four_pin_hinge", {nullptr, nullptr, nullptr, 4}},
                                                               {"tetra_five_pin", {5, 5, 5, 5, 5, 5}}};
        for (const char* design : {"tetra", "cube", "three_net"})
            running[design] = std::async(std::launch::async, [design = std::string{design}] { return solve(design_board(design)); });
        for (const auto& [name, pins] : tetra_pins) {
            nlohmann::json j = design_json("tetra");
            j["jointPins"] = pins;
            running[name] = std::async(std::launch::async, [j] { return solve(build_board(parse_design(j), fab_library())); });
        }
        std::map<std::string, solution> out;
        for (auto& [design, result] : running) out.emplace(design, result.get());
        return out;
    }();
    return all.at(name);
}

}  // namespace chitos::testing
