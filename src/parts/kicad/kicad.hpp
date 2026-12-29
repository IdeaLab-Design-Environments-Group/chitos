#ifndef CHITOS_KICAD_HPP
#define CHITOS_KICAD_HPP

#include <optional>
#include <stdexcept>
#include <string>
#include <string_view>
#include <utility>
#include <variant>
#include <vector>

// Reads the s-expressions of a KiCad footprint file.
namespace kicad {

struct sexp;
using sexp_list = std::vector<sexp>;

struct atom {
    std::string text;
};
struct quoted {
    std::string text;
};

struct sexp {
    std::variant<atom, quoted, sexp_list> value;
};

class parse_error : public std::runtime_error {
public:
    using std::runtime_error::runtime_error;
};

sexp parse(std::string_view src);

// Atom or string contents, empty for a list.
std::string text(const sexp& s);

// The value as a float, 0 if it does not read as one.
double num(const sexp& s);

// The whole text as a float, or nothing.
std::optional<double> parse_float(std::string_view s);

// Args of the direct child headed by name, e.g. (at 1 2) gives [1, 2]. Missing reads as empty.
sexp_list named(const sexp_list& items, std::string_view name);

// The whole direct child headed by name, head included.
std::optional<sexp_list> child(const sexp_list& items, std::string_view name);

// The top-level list's items, empty if the document is not a list.
sexp_list top_items(const sexp& doc);

}  // namespace kicad

#endif  // CHITOS_KICAD_HPP
