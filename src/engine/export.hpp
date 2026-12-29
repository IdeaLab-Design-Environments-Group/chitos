#ifndef CHITOS_EXPORT_HPP
#define CHITOS_EXPORT_HPP

#include <nlohmann/json.hpp>

#include "mesh/mesh.hpp"
#include "routing/solve.hpp"

// JSON for the app.
namespace chitos {

// src/schema/result.schema.json
nlohmann::json result_json(const solution& s);

// {tiles, notes}, each tile with its corners flat and folded.
nlohmann::json surface_json(const tile_surface& surface);

// src/schema/tiles.schema.json without the notes, which the app gathers.
nlohmann::json net_json(const net& n);

}  // namespace chitos

#endif  // CHITOS_EXPORT_HPP
