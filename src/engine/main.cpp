#include <cmath>
#include <exception>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <iterator>
#include <stdexcept>
#include <string>
#include <vector>

#include <nlohmann/json.hpp>

#include "design/design.hpp"
#include "engine/export.hpp"
#include "parts/part_table.hpp"

namespace {

enum exit_code { verified = 0, not_verified = 1, bad_input = 2 };

int usage()
{
    std::cerr << "usage: chitos surface in.json out.json\n"
                 "       chitos pattern in.json out.json\n"
                 "       chitos parts out.json [--footprints dir]\n"
                 "       chitos route design.json out.json [--footprints dir]\n";
    return bad_input;
}

std::string read_text(const std::string& path)
{
    std::ifstream in{path, std::ios::binary};
    if (!in) throw std::runtime_error{"cannot read " + path};
    return {std::istreambuf_iterator<char>{in}, {}};
}

void write_json(const std::string& path, const nlohmann::json& j)
{
    std::ofstream out{path};
    out << j.dump(1) << '\n';
    if (!out) throw std::runtime_error{"cannot write " + path};
}

// Only the footprints the design uses; a missing one is reported with the part that asks for it.
chitos::footprint_texts read_footprints(const chitos::design& d, const std::string& dir)
{
    chitos::footprint_texts out;
    for (const chitos::design_part& p : d.parts)
        if (std::ifstream in{dir + "/" + p.footprint + ".kicad_mod", std::ios::binary}; in)
            out[p.footprint] = {std::istreambuf_iterator<char>{in}, {}};
    return out;
}

int list_parts(const std::string& out, const std::string& dir)
{
    chitos::footprint_texts all;
    for (const auto& file : std::filesystem::directory_iterator{dir})
        if (file.path().extension() == ".kicad_mod") all[file.path().stem().string()] = read_text(file.path().string());
    const auto table = chitos::part_table(all, {});
    std::ofstream file{out};
    // a line for each part keeps diffs readable
    const char* before = "{\n";
    for (const auto& [name, part] : table.items()) {
        file << before << nlohmann::json(name) << ": " << part.dump();
        before = ",\n";
    }
    file << "\n}\n";
    if (!file) throw std::runtime_error{"cannot write " + out};
    return verified;
}

std::string summary(const chitos::solution& s)
{
    double wire = 0;
    for (const auto& r : s.routes)
        for (const int e : r.edges) wire += s.b.graph.edges[e].length;
    const auto whole = [](double v) { return std::to_string(std::lround(v)); };
    const std::size_t left = s.stats.pads_left;
    return (left > 0 ? std::to_string(left) + " pads left out, " : "") + std::to_string(s.b.holes.size()) + " holes, " + whole(wire) +
           " mm of wire, " + std::to_string(chitos::connectors_used(s).size()) + " connectors, cost " + whole(s.stats.objective) + ", " +
           whole(s.stats.seconds) + " s";
}

int convert(const std::string& in, const std::string& out, nlohmann::json (*work)(const nlohmann::json&))
{
    write_json(out, work(nlohmann::json::parse(read_text(in))));
    return verified;
}

int route(const std::string& in, const std::string& out, const std::string& footprints)
{
    const chitos::design d = chitos::parse_design(nlohmann::json::parse(read_text(in)));
    const chitos::board b = chitos::build_board(d, read_footprints(d, footprints));
    const chitos::solution s = chitos::solve(b, [](const chitos::solution& better) {
        std::cerr << "chitos: better routing, " << summary(better) << '\n';
    });
    write_json(out, chitos::result_json(s));
    std::cerr << "chitos: " << (s.check.ok ? "verified" : "NOT verified") << ", " << summary(s) << '\n';
    for (const std::string& m : s.check.messages) std::cerr << "  " << m << '\n';
    return s.check.ok ? verified : not_verified;
}

}  // namespace

int main(int argc, char** argv)
{
    std::vector<std::string> args(argv + 1, argv + argc);
    std::string footprints = CHITOS_FOOTPRINT_DIR;
    try {
        if (args.size() == 3 && args[0] == "surface") return convert(args[1], args[2], chitos::surface_json);
        if (args.size() == 3 && args[0] == "pattern") return convert(args[1], args[2], chitos::pattern_json);
        if (args.size() > 3 && args[args.size() - 2] == "--footprints") {
            footprints = args.back();
            args.resize(args.size() - 2);
        }
        if (args.size() == 2 && args[0] == "parts") return list_parts(args[1], footprints);
        if (args.size() == 3 && args[0] == "route") return route(args[1], args[2], footprints);
    } catch (const std::exception& e) {
        std::cerr << "chitos: " << e.what() << '\n';
        return bad_input;
    }
    return usage();
}
