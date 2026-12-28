#ifndef CHITOS_EXPORT_HPP
#define CHITOS_EXPORT_HPP

#include <nlohmann/json.hpp>

#include "chitos/mesh.hpp"
#include "chitos/solve.hpp"

// JSON for the app.
namespace chitos {

// core/schema/result.schema.json
nlohmann::json result_json(const solution& s);

// {tiles, notes}, each tile with its corners flat and folded.
nlohmann::json surface_json(const tile_surface& surface);

// core/schema/tiles.schema.json without the notes, which the app gathers.
nlohmann::json net_json(const net& n);

}  // namespace chitos

#endif  // CHITOS_EXPORT_HPP
