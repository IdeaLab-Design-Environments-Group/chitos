#ifndef CHITOS_TESTS_SOLUTIONS_HPP
#define CHITOS_TESTS_SOLUTIONS_HPP

#include "chitos/solve.hpp"

namespace chitos::testing {

// Full solves shared by the suite, run in parallel on first use: solving is the slow part.
const solution& default_solution();
const solution& five_pin_solution();  // 5-pin connectors on every joint

}  // namespace chitos::testing

#endif  // CHITOS_TESTS_SOLUTIONS_HPP
