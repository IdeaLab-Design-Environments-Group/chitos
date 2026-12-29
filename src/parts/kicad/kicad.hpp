#ifndef CHITOS_KICAD_HPP
#define CHITOS_KICAD_HPP

#include <stdexcept>
#include <string>
#include <string_view>
#include <vector>

// Reads the s-expressions of a KiCad footprint file.
namespace kicad {

struct sexp {
    std::string text;         // atom or string, empty for a list
    std::vector<sexp> items;  // of a list
};

class parse_error : public std::runtime_error {
public:
    using std::runtime_error::runtime_error;
};

sexp parse(std::string_view src);

// The text as a float, 0 if it does not read as one.
double num(const sexp& s);

// The first item that is a list headed by name, head included; an empty one if there is none.
const sexp& child(const sexp& list, std::string_view name);

}  // namespace kicad

#endif  // CHITOS_KICAD_HPP
