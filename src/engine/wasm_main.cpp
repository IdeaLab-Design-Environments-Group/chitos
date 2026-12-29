#include <exception>
#include <string>

#include <emscripten/bind.h>
#include <nlohmann/json.hpp>

#include "design/design.hpp"
#include "engine/export.hpp"

namespace {

using nlohmann::json;

template <typename Work>
std::string answer(Work work)
{
    try {
        return work().dump();
    } catch (const std::exception& e) {
        return json{{"error", e.what()}}.dump();
    }
}

std::string surface(const std::string& input)
{
    return answer([&] { return chitos::surface_json(json::parse(input)); });
}

std::string pattern(const std::string& input)
{
    return answer([&] { return chitos::pattern_json(json::parse(input)); });
}

std::string route(const std::string& design, const std::string& footprints, const emscripten::val& on_solution)
{
    return answer([&] {
        const auto library = json::parse(footprints).get<chitos::footprint_texts>();
        const chitos::board b = chitos::build_board(chitos::parse_design(json::parse(design)), library);
        return chitos::result_json(chitos::solve(b, [&](const chitos::solution& better) {
            on_solution(chitos::result_json(better).dump());
        }));
    });
}

}  // namespace

EMSCRIPTEN_BINDINGS(chitos)
{
    emscripten::function("surface", &surface);
    emscripten::function("pattern", &pattern);
    emscripten::function("route", &route);
}
