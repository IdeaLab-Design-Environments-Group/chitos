#ifndef CHITOS_EXPORT_HPP
#define CHITOS_EXPORT_HPP

#include <nlohmann/json.hpp>

#include "chitos/mesh.hpp"
#include "chitos/params.hpp"
#include "chitos/solve.hpp"

// JSON for the app.
namespace chitos {

// schema/result.schema.json
nlohmann::json result_json(const solution& s);

// schema/tiles.schema.json
nlohmann::json tiles_json(const tile_net& tiles, const params& p);

}  // namespace chitos

#endif  // CHITOS_EXPORT_HPP
