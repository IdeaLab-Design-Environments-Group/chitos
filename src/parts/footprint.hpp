#ifndef CHITOS_FOOTPRINT_HPP
#define CHITOS_FOOTPRINT_HPP

#include <map>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

#include "geometry/freespace.hpp"
#include "geometry/net.hpp"

// Part sizes read from KiCad footprints of the fab library, in mm, y up.
namespace chitos {

struct footprint_pad {
    std::string name;
    vec2 pos{vec2::Zero()};
    vec2 size{vec2::Zero()};  // extent along x, y
    bool round{};             // circle pad, diameter size.x()
    bool leg{};               // through-hole: its leg pokes through the tile
    bool covered{};           // under the part: a cable reaches it only from the underside
    vec2 out{vec2::Zero()};   // unit, the way out from the part; zero for a covered pad
};

struct footprint_info {
    std::string name;
    std::vector<footprint_pad> pads;
    polygon courtyard;
    polygon body;                 // the part itself, inside its courtyard
    vec2 size{vec2::Zero()};      // courtyard extent
    vec2 centre{vec2::Zero()};    // of that extent
    std::optional<double> cell;   // radius of the coin cell it holds, centred on the origin

    // First pad with this name; throws std::out_of_range if there is none.
    const footprint_pad& pad(std::string_view pad_name) const;
};

// .kicad_mod texts by footprint name.
using footprint_texts = std::map<std::string, std::string>;

// Throws std::runtime_error if the text is not a KiCad footprint with pads.
footprint_info parse_footprint(const std::string& name, const std::string& text);

}  // namespace chitos

#endif  // CHITOS_FOOTPRINT_HPP
