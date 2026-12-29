#ifndef CHITOS_TESTS_DESIGNS_HPP
#define CHITOS_TESTS_DESIGNS_HPP

#include <string>

#include <nlohmann/json.hpp>

#include "routing/board.hpp"
#include "routing/solve.hpp"

namespace chitos::testing {

// Every footprint of src/parts/fab.
const footprint_texts& fab_library();
footprint_info fab_footprint(const std::string& name);
const footprint_pad& pad_called(const footprint_info& fp, const std::string& name);

// tests/fixtures/designs/<name>.design.json
nlohmann::json design_json(const std::string& name);
board design_board(const std::string& name);
// With limits so long that only the work done ends a search, on a slow machine too.
board patient_board(const nlohmann::json& design);

const part& part_called(const board& b, const std::string& id);
const part_pad& pad_called(const part& pt, const std::string& name);

// Full solves shared by the slow suite, all run in parallel on first use: solving is the slow part.
const solution& solved(const std::string& name);

}  // namespace chitos::testing

#endif  // CHITOS_TESTS_DESIGNS_HPP
