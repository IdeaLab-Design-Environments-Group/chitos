#include "parts/part_table.hpp"

#include <algorithm>
#include <cmath>
#include <cstdio>
#include <limits>
#include <sstream>

#include "geometry/overlap.hpp"
#include "parts/kicad/kicad.hpp"

namespace chitos {

namespace {

using json = nlohmann::ordered_json;

constexpr double grid = 1e4;  // table entries per mm

// Without the sign of a zero.
double rounded(double v) { return std::round(v * grid) / grid + 0.0; }

json pair(const vec2& p) { return json::array({rounded(p.x()), rounded(p.y())}); }

json box(const polygon& ring)
{
    vec2 lo = ring.front();
    vec2 hi = ring.front();
    for (const vec2& p : ring) {
        lo = lo.cwiseMin(p);
        hi = hi.cwiseMax(p);
    }
    return json::array({rounded(lo.x()), rounded(lo.y()), rounded(hi.x()), rounded(hi.y())});
}

bool is_url(const std::string& word)
{
    const std::size_t start = word.find_first_not_of("([<\"'");
    return start != std::string::npos && (word.compare(start, 7, "http://") == 0 || word.compare(start, 8, "https://") == 0);
}

// One line, single spaces, no web addresses nor the punctuation that led up to one.
std::string tidy(const std::string& text)
{
    std::istringstream words{text};
    std::string out;
    for (std::string word; words >> word;)
        if (!is_url(word)) out += (out.empty() ? "" : " ") + word;
    return out.erase(out.find_last_not_of(" ,;:-(") + 1);
}

std::string blocked(const footprint_info& fp, const params& p)
{
    double nearest = std::numeric_limits<double>::infinity();
    std::string pads;
    for (std::size_t i = 0; i < fp.pads.size(); ++i)
        for (std::size_t j = i + 1; j < fp.pads.size(); ++j) {
            const footprint_pad& a = fp.pads[i];
            const footprint_pad& b = fp.pads[j];
            const double apart = (a.pos - b.pos).norm();
            if (a.name.empty() || b.name.empty() || a.name == b.name || apart >= nearest) continue;
            nearest = apart;
            pads = a.name + " and " + b.name;
        }
    if (nearest >= strip_touch_fraction * p.cableDiameter) return "";
    char why[160];
    std::snprintf(why, sizeof why, "pads %s are %.2f mm apart, too close for %.2f mm cables", pads.c_str(), nearest, p.cableDiameter);
    return why;
}

}  // namespace

std::string part_note(const std::string& name, const std::string& text)
{
    const kicad::sexp_list items = kicad::top_items(kicad::parse(text));
    for (const char* key : {"descr", "tags"})
        if (const auto value = kicad::named(items, key); !value.empty())
            if (std::string note = tidy(kicad::text(value[0])); !note.empty()) return note;
    std::string words = name;
    std::replace(words.begin(), words.end(), '_', ' ');
    return tidy(words);
}

nlohmann::ordered_json part_table(const footprint_texts& footprints, const params& p)
{
    json out = json::object();
    for (const auto& [name, text] : footprints) {
        const footprint_info fp = parse_footprint(name, text);
        json pads = json::array();
        for (const footprint_pad& pad : fp.pads)
            pads.push_back({{"name", pad.name},
                            {"pos", pair(pad.pos)},
                            {"size", pair(pad.size)},
                            {"round", pad.round},
                            {"side", pad.leg || pad.covered ? "bottom" : "top"}});
        json part{{"note", part_note(name, text)}, {"pads", pads}, {"courtyard", box(fp.courtyard)}, {"body", box(fp.body)}};
        if (fp.cell) part["cell"] = *fp.cell;
        if (const std::string why = blocked(fp, p); !why.empty()) part["blocked"] = why;
        out[name] = part;
    }
    return out;
}

}  // namespace chitos
