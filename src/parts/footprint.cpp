#include "parts/footprint.hpp"

#include <algorithm>
#include <array>
#include <cmath>
#include <cstdlib>
#include <limits>
#include <stdexcept>
#include <utility>

#include "parts/kicad/kicad.hpp"

namespace chitos {

namespace {

constexpr double courtyard_excess = 0.25;  // KiCad draws courtyards this far off the part
constexpr double exposed_pad_inset = 0.5;  // a middle pad this far inside the part on every side is under it
constexpr double line_join = 0.05;         // courtyard lines whose ends come this close meet
constexpr double same = 1e-6;

// KiCad's y points down; flip it so footprints read the same way up as the flat net.
vec2 xy(const kicad::sexp_list& args)
{
    if (args.size() < 2) return vec2::Zero();
    return {kicad::num(args[0]), -kicad::num(args[1])};
}

bool on_layer(const kicad::sexp_list& item, const char* name)
{
    const auto layer = kicad::named(item, "layer");
    return !layer.empty() && kicad::text(layer[0]) == name;
}

struct extent {
    vec2 lo{vec2::Constant(std::numeric_limits<double>::infinity())};
    vec2 hi{vec2::Constant(-std::numeric_limits<double>::infinity())};
    void add(const vec2& p)
    {
        lo = lo.cwiseMin(p);
        hi = hi.cwiseMax(p);
    }
    bool empty() const { return lo.x() > hi.x(); }
    polygon box() const { return {lo, {hi.x(), lo.y()}, hi, {lo.x(), hi.y()}}; }
};

extent extent_of(const polygon& ring)
{
    extent e;
    for (const vec2& p : ring) e.add(p);
    return e;
}

// One drawn item as a chain of points; rectangles, circles and polygons are closed rings.
struct stroke {
    polygon points;
    bool closed{};
};

stroke read_stroke(const kicad::sexp_list& item)
{
    const std::string head = kicad::text(item[0]);
    stroke s;
    if (head == "fp_rect") {
        extent e;
        e.add(xy(kicad::named(item, "start")));
        e.add(xy(kicad::named(item, "end")));
        return {e.box(), true};
    }
    if (head == "fp_circle") {
        const vec2 c = xy(kicad::named(item, "center"));
        return {circle_polygon(c, (xy(kicad::named(item, "end")) - c).norm()), true};
    }
    if (head == "fp_poly") {
        if (const auto pts = kicad::child(item, "pts"))
            for (std::size_t i = 1; i < pts->size(); ++i)
                if (const auto* p = std::get_if<kicad::sexp_list>(&(*pts)[i].value); p && kicad::text((*p)[0]) == "xy")
                    s.points.push_back(xy({p->begin() + 1, p->end()}));
        s.closed = true;
        return s;
    }
    for (const char* key : {"start", "mid", "end"})
        if (const auto args = kicad::named(item, key); args.size() >= 2) s.points.push_back(xy(args));
    return s;
}

// The strokes joined end to end into one ring, or their extent if they do not close.
polygon outline_of(std::vector<stroke> strokes)
{
    for (const stroke& s : strokes)
        if (s.closed && strokes.size() == 1) return s.points;
    extent all;
    for (const stroke& s : strokes)
        for (const vec2& p : s.points) all.add(p);
    polygon ring = strokes.back().points;
    bool open = strokes.back().closed || ring.empty();
    strokes.pop_back();
    while (!strokes.empty() && !open) {
        const auto next = std::find_if(strokes.begin(), strokes.end(), [&](const stroke& s) {
            return !s.points.empty() && ((s.points.front() - ring.back()).norm() < line_join ||
                                         (s.points.back() - ring.back()).norm() < line_join);
        });
        open = next == strokes.end();
        if (open) break;
        if ((next->points.front() - ring.back()).norm() >= line_join) std::reverse(next->points.begin(), next->points.end());
        // ends a little apart are both corners
        const bool shared = (next->points.front() - ring.back()).norm() < same;
        ring.insert(ring.end(), next->points.begin() + (shared ? 1 : 0), next->points.end());
        strokes.erase(next);
    }
    if (open || (ring.front() - ring.back()).norm() > line_join) return all.box();
    if ((ring.front() - ring.back()).norm() < same) ring.pop_back();
    return ring.size() < 3 ? all.box() : ring;
}

footprint_pad read_pad(const kicad::sexp_list& item)
{
    footprint_pad p;
    p.name = kicad::text(item[1]);
    p.leg = item.size() > 2 && kicad::text(item[2]) != "smd";
    p.round = item.size() > 3 && kicad::text(item[3]) == "circle";
    const auto at = kicad::named(item, "at");
    p.pos = xy(at);
    const auto size = kicad::named(item, "size");
    if (size.size() < 2) return p;
    const double turn = at.size() > 2 ? kicad::num(at[2]) * M_PI / 180 : 0;
    const double c = std::abs(std::cos(turn));
    const double s = std::abs(std::sin(turn));
    const double w = kicad::num(size[0]);
    const double h = kicad::num(size[1]);
    p.size = {c * w + s * h, s * w + c * h};
    return p;
}

bool has_copper(const kicad::sexp_list& pad)
{
    const auto layers = kicad::named(pad, "layers");
    return std::any_of(layers.begin(), layers.end(), [](const kicad::sexp& l) {
        const std::string name = kicad::text(l);
        return name.size() > 3 && name.compare(name.size() - 3, 3, ".Cu") == 0;
    });
}

// Radius of the cell a coin-cell footprint is named after, as in CR2032: 20 mm across, 3.2 mm high.
std::optional<double> cell_radius(const std::string& name)
{
    constexpr double mm_across = 2.0;
    const auto at = name.find("CR");
    if (name.find("Coin-Cell") == std::string::npos || at == std::string::npos) return std::nullopt;
    const int diameter = std::atoi(name.substr(at + 2, 2).c_str());
    if (diameter <= 0) return std::nullopt;
    return diameter / mm_across;
}

// Whether a pad lies in the straight strip a cable would leave pad i through.
bool way_blocked(const std::vector<footprint_pad>& pads, std::size_t i, const vec2& dir)
{
    const vec2 across(-dir.y(), dir.x());
    const footprint_pad& p = pads[i];
    return std::any_of(pads.begin(), pads.end(), [&](const footprint_pad& q) {
        if (&q == &p || q.name == p.name) return false;
        const vec2 d = q.pos - p.pos;
        return d.dot(dir) > 0 && std::abs(d.dot(across)) < (std::abs(p.size.dot(across)) + std::abs(q.size.dot(across))) / 2 - same;
    });
}

// Sets how each pad is reached: outwards over the nearest side of the body with no other pad in the way, or
// from the underside if the cell or the package covers it.
void find_access(footprint_info& fp)
{
    const extent body = extent_of(fp.body);
    const vec2 middle = (body.lo + body.hi) / 2;
    const vec2 half = (body.hi - body.lo) / 2;
    extent row;
    for (const footprint_pad& p : fp.pads) {
        row.add(p.pos - p.size / 2);
        row.add(p.pos + p.size / 2);
    }
    const vec2 row_middle = (row.lo + row.hi) / 2;
    const std::array<vec2, 4> sides{vec2{1, 0}, vec2{-1, 0}, vec2{0, 1}, vec2{0, -1}};
    for (std::size_t i = 0; i < fp.pads.size(); ++i) {
        footprint_pad& p = fp.pads[i];
        double best = std::numeric_limits<double>::infinity();
        double inset = std::numeric_limits<double>::infinity();
        for (const vec2& d : sides) {
            const double reach = std::abs(half.dot(d));
            const double offset = (p.pos - middle).dot(d);
            const double gap = reach - offset - std::abs(p.size.dot(d)) / 2;
            inset = std::min(inset, gap);
            // a pad well off centre leaves over that side, which settles near ties
            const double score = gap - offset / reach / 2;
            if (score >= best - same || way_blocked(fp.pads, i, d)) continue;
            best = score;
            p.out = d;
        }
        const bool in_middle = ((p.pos - row_middle).cwiseAbs() - p.size / 2).maxCoeff() <= same;
        p.covered = !std::isfinite(best) || (fp.cell && p.pos.norm() < *fp.cell) ||
                    (fp.pads.size() > 2 && in_middle && inset >= exposed_pad_inset);
        if (p.covered) p.out = vec2::Zero();
    }
}

}  // namespace

const footprint_pad& footprint_info::pad(std::string_view pad_name) const
{
    for (const footprint_pad& p : pads)
        if (p.name == pad_name) return p;
    throw std::out_of_range(name + " has no pad " + std::string(pad_name));
}

footprint_info parse_footprint(const std::string& name, const std::string& text)
{
    footprint_info fp;
    fp.name = name;
    fp.cell = cell_radius(name);
    std::vector<stroke> court;
    extent drawn;  // stands in for a missing courtyard
    try {
        for (const kicad::sexp& s : kicad::top_items(kicad::parse(text))) {
            const auto* item = std::get_if<kicad::sexp_list>(&s.value);
            if (item == nullptr || item->empty()) continue;
            const std::string head = kicad::text((*item)[0]);
            if (head == "pad" && item->size() > 1 && has_copper(*item)) {
                fp.pads.push_back(read_pad(*item));
                drawn.add(fp.pads.back().pos - fp.pads.back().size / 2);
                drawn.add(fp.pads.back().pos + fp.pads.back().size / 2);
            } else if (head.rfind("fp_", 0) == 0 && head != "fp_text") {
                if (on_layer(*item, "F.CrtYd")) court.push_back(read_stroke(*item));
                if (on_layer(*item, "F.Fab"))
                    for (const vec2& p : read_stroke(*item).points) drawn.add(p);
            }
        }
    } catch (const kicad::parse_error& e) {
        throw std::runtime_error("footprint " + name + ": " + e.what());
    }
    if (fp.pads.empty()) throw std::runtime_error("footprint " + name + " has no pads");
    if (court.empty()) {
        fp.body = drawn.box();
        fp.courtyard = grown(fp.body, courtyard_excess);
    } else {
        fp.courtyard = counter_clockwise(outline_of(std::move(court)));
        fp.body = grown(fp.courtyard, -courtyard_excess);
        if (fp.body.empty()) fp.body = fp.courtyard;
    }
    const extent e = extent_of(fp.courtyard);
    fp.size = e.hi - e.lo;
    fp.centre = (e.lo + e.hi) / 2;
    find_access(fp);
    return fp;
}

}  // namespace chitos
