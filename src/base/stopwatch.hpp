#ifndef CHITOS_STOPWATCH_HPP
#define CHITOS_STOPWATCH_HPP

#include <chrono>

namespace chitos {

// Wall time since it was made.
class stopwatch {
public:
    double seconds() const { return std::chrono::duration<double>(std::chrono::steady_clock::now() - start_).count(); }

private:
    std::chrono::steady_clock::time_point start_{std::chrono::steady_clock::now()};
};

}  // namespace chitos

#endif  // CHITOS_STOPWATCH_HPP
