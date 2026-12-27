#ifndef CHITOS_PART_TABLE_HPP
#define CHITOS_PART_TABLE_HPP

#include <string>

#include <nlohmann/json.hpp>

#include "chitos/footprint.hpp"
#include "chitos/params.hpp"

// What the app knows of the fab library, so that it reads no KiCad files itself.
namespace chitos {

// The footprint's description in one line without web addresses, else its tags, else its name in words.
std::string part_note(const std::string& name, const std::string& text);

// Every footprint by name: note, pads, courtyard and body as [x0, y0, x1, y1], the coin cell's radius if it holds one,
// and, where two of its pads are too close for cables, why under "blocked".
nlohmann::ordered_json part_table(const footprint_texts& footprints, const params& p);

}  // namespace chitos

#endif  // CHITOS_PART_TABLE_HPP
