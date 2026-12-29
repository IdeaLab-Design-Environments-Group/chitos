#ifndef CHITOS_EXPORT_HPP
#define CHITOS_EXPORT_HPP

#include <nlohmann/json.hpp>

#include "routing/solve.hpp"

// JSON for the app.
namespace chitos {

// src/schema/result.schema.json
nlohmann::json result_json(const solution& s);

// Of {mesh, longestEdge, maxTiles}: {tiles, notes}, each tile with its corners flat and folded.
nlohmann::json surface_json(const nlohmann::json& input);

// src/schema/tiles.schema.json without the notes, which the app gathers.
nlohmann::json net_json(const net& n);

// The same of {pattern}.
nlohmann::json pattern_json(const nlohmann::json& input);

}  // namespace chitos

#endif  // CHITOS_EXPORT_HPP
