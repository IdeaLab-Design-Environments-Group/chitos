#ifndef CHITOS_EXPORT_HPP
#define CHITOS_EXPORT_HPP

#include <nlohmann/json.hpp>

#include "chitos/params.hpp"
#include "chitos/solve.hpp"

// The result JSON, as schema/result.schema.json describes it.
namespace chitos {

nlohmann::json result_json(const solution& s, const params& p);

}  // namespace chitos

#endif  // CHITOS_EXPORT_HPP
