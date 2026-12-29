#include "parts/pogo.hpp"
#include "geometry/plane.hpp"

#include <algorithm>
#include <array>
#include <utility>
#include <cmath>
#include <limits>
#include <numeric>
#include <optional>

#include <Eigen/Geometry>

namespace chitos {

namespace {

constexpr int fewest_pins = 2;  // EDAC MPM/MPF VB0
constexpr int most_pins = 5;

vec2 inward_normal(const face& f, int side)
{
    const vec2 d = (f.flat[(side + 1) % f.corners()] - f.flat[side]).normalized();
    return {-d.y(), d.x()};  // faces are CCW, so the interior is on the left
}

bool inside(const face& f, const vec2& p)
{
    bool in = false;
    for (int k = 0; k < f.corners(); ++k) {
        const vec2& a = f.flat[k];
        const vec2& b = f.flat[(k + 1) % f.corners()];
        if ((a.y() > p.y()) != (b.y() > p.y()) && p.x() < a.x() + (b.x() - a.x()) * (p.y() - a.y()) / (b.y() - a.y())) in = !in;
    }
    return in;
}

double edge_distance(const face& f, const vec2& p)
{
    double least = std::numeric_limits<double>::infinity();
    for (int k = 0; k < f.corners(); ++k) {
        const vec2 side = f.flat[(k + 1) % f.corners()] - f.flat[k];
        const double t = std::clamp((p - f.flat[k]).dot(side) / side.squaredNorm(), 0.0, 1.0);
        least = std::min(least, (p - f.flat[k] - t * side).norm());
    }
    return least;
}

// Velocity direction of point x (folded) while face f turns about its hinge; the parent's pose places the
// hinge where it ends up, which is all the relative motion needs.
vec3 hinge_velocity(const net& net, const face& f, const vec3& x)
{
    const int s = *f.hinge_side;
    const face& parent = net.faces[f.parent];
    const vec3 h0 = parent.to_folded(f.flat[s]);
    const vec3 axis = (parent.to_folded(f.flat[(s + 1) % f.corners()]) - h0).normalized();
    return axis.cross(x - h0);
}

// mm a housing set right against a tile may dip into it, for tiles whose corners were rounded
constexpr double flush = 0.01;

std::optional<pogo_pair> make_pair(const net& net, int pin_face, int pin_side, int pad_face, int pad_side, double t,
                                   int closing_face, const joint_geometry& jg, const params& p)
{
    const face& pf = net.faces[pin_face];
    const face& qf = net.faces[pad_face];
    pogo_pair q;
    q.pin_face = pin_face;
    q.pad_face = pad_face;
    q.pad = qf.side_point(pad_side, t) + jg.pad_setback * inward_normal(qf, pad_side);
    if (!inside(qf, q.pad)) return std::nullopt;
    q.meet = qf.to_folded(q.pad);

    // pins come from the inner side and press straight down onto the pad
    const vec3 axis = -folded_normal(qf);
    q.base = q.meet + axis * jg.standoff;
    const vec3 pin_normal = folded_normal(pf);
    if (-pin_normal.dot(q.base - pf.folded[0]) <= 0) return std::nullopt;
    // the male housing, back corners included, stays on the inner side of the pin tile
    const vec3 across = qf.rotation * lift(inward_normal(qf, pad_side)) * (p.pogoHousingWidth / 2);
    const vec3 back = q.base + axis * p.pogoMaleHeight;
    for (const vec3& corner : {vec3{back + across}, vec3{back - across}})
        if (-pin_normal.dot(corner - pf.folded[0]) < -flush) return std::nullopt;
    q.riser = -pin_normal.dot(back - pf.folded[0]);
    const vec3 foot = back + pin_normal * q.riser;
    q.lead = jg.hole_setback - jg.tail_setback;
    q.pin = (pf.rotation.transpose() * (foot - pf.offset)).head<2>() + q.lead * inward_normal(pf, pin_side);
    if (!inside(pf, q.pin) || edge_distance(pf, q.pin) < p.holeEdgeClearance) return std::nullopt;

    if (closing_face < 0) return q;
    // motion of the closing fold, relative to the faces already in place
    const vec3 v = hinge_velocity(net, net.faces[closing_face], q.meet);
    q.axis_angle = std::acos(std::min(1.0, std::abs(v.normalized().dot(axis))));
    if (q.axis_angle > p.pogoMaxAxisAngle) return std::nullopt;
    return q;
}

// Which tile carries the pins at a joint; t is measured along side_a of face_a.
struct orientation {
    int pin_face{};
    int pad_face{};
    int pad_side{};
    int pin_side{};
    bool pad_on_a{};
    int closing_face{};  // whose fold closes the joint; -1 between sheets, where the motion is along the pins
    double length{};     // of the joint
    joint_geometry jg;
};

// Pins of a housing centred at distance `along` from the start of the pad face's seam side, if all pass.
std::optional<std::vector<pogo_pair>> make_row(const net& net, int pins, const orientation& o, double along, const params& p)
{
    std::vector<pogo_pair> row;
    for (int k = 0; k < pins; ++k) {
        const double t = (along + (k - (pins - 1) / 2.0) * p.pogoPitch) / o.length;
        auto q = make_pair(net, o.pin_face, o.pin_side, o.pad_face, o.pad_side, t, o.closing_face, o.jg, p);
        if (!q) return std::nullopt;
        row.push_back(*q);
    }
    return row;
}

pogo_connector shape_of(const net& net, int seam_id, const std::vector<pogo_pair>& row, const orientation& o, const params& p)
{
    const int pins = static_cast<int>(row.size());
    pogo_connector c;
    c.seam = seam_id;
    c.pins = pins;
    c.pin_face = row.front().pin_face;
    c.pad_face = row.front().pad_face;
    c.length = pogo_housing_length(pins, p);
    c.female_length = pogo_female_length(pins, p);
    c.male_width = o.jg.male_to - o.jg.male_from;
    c.male_housing = o.jg.housing_to - o.jg.male_from;
    c.standoff = o.jg.standoff;
    c.male_dir = (row.back().pin - row.front().pin).normalized();
    c.female_dir = (row.back().pad - row.front().pad).normalized();
    for (const pogo_pair& q : row) {
        c.male_holes += q.pin / pins;
        c.female_centre += q.pad / pins;
    }
    c.male_centre = c.male_holes + inward_normal(net.faces[c.pin_face], o.pin_side) *
                                       ((o.jg.male_from + o.jg.male_to) / 2 - o.jg.hole_setback);
    return c;
}

void commit(pogo_connector c, std::vector<pogo_pair> row, pogo_set& out)
{
    const int id = static_cast<int>(out.connectors.size());
    for (int k = 0; k < static_cast<int>(row.size()); ++k) {
        row[k].seam = c.seam;
        row[k].connector = id;
        row[k].index = k;
        c.pairs.push_back(static_cast<int>(out.pairs.size()));
        out.pairs.push_back(row[k]);
    }
    out.connectors.push_back(std::move(c));
}

constexpr double on_border = 1e-6;  // mm

struct box {
    vec2 centre;
    vec2 dir;
    double half_length;
    double half_width;
};

// Separating axis test; boxes that touch count as overlapping.
bool boxes_overlap(const box& a, const box& b)
{
    const vec2 d = b.centre - a.centre;
    const auto reach = [](const box& x, const vec2& n) {
        const vec2 side{-x.dir.y(), x.dir.x()};
        return x.half_length * std::abs(x.dir.dot(n)) + x.half_width * std::abs(side.dot(n));
    };
    for (const vec2& n : {a.dir, vec2{-a.dir.y(), a.dir.x()}, b.dir, vec2{-b.dir.y(), b.dir.x()}})
        if (std::abs(d.dot(n)) > reach(a, n) + reach(b, n)) return false;
    return true;
}

bool holds(const box& b, const vec2& q)
{
    const vec2 r = q - b.centre;
    return std::abs(r.dot(b.dir)) <= b.half_length && std::abs(r.x() * b.dir.y() - r.y() * b.dir.x()) <= b.half_width;
}

std::array<box, 2> housings_of(const pogo_connector& c, const params& p, double margin)
{
    vec2 away{-c.male_dir.y(), c.male_dir.x()};
    if (away.dot(c.male_holes - c.male_centre) < 0) away = -away;
    const vec2 male = c.male_centre - away * ((c.male_width - c.male_housing) / 2);
    return {box{male, c.male_dir, c.length / 2 + margin, c.male_housing / 2 + margin},
            box{c.female_centre, c.female_dir, c.female_length / 2 + margin, p.pogoFemaleWidth / 2 + margin}};
}

bool housings_overlap(const pogo_connector& a, const pogo_connector& b, const params& p, double margin)
{
    const std::array<box, 2> of_a = housings_of(a, p, margin);
    const std::array<box, 2> of_b = housings_of(b, p, margin);
    const std::array<int, 2> faces_a{a.pin_face, a.pad_face};
    const std::array<int, 2> faces_b{b.pin_face, b.pad_face};
    for (int i = 0; i < 2; ++i)
        for (int j = 0; j < 2; ++j)
            if (faces_a[i] == faces_b[j] && boxes_overlap(of_a[i], of_b[j])) return true;
    return false;
}

// Whether a's male tails come through too near a housing of b or the holes of its male tails.
bool tails_crowd(const pogo_connector& a, const pogo_connector& b, const params& p)
{
    const auto hole = [&](const pogo_connector& c, int k) -> vec2 {
        return c.male_holes + (k - (c.pins - 1) / 2.0) * p.pogoPitch * c.male_dir;
    };
    const auto [male, female] = housings_of(b, p, tail_hole / 2 + p.pogoConnectorGap);
    for (int i = 0; i < a.pins; ++i) {
        const vec2 h = hole(a, i);
        if ((a.pin_face == b.pin_face && holds(male, h)) || (a.pin_face == b.pad_face && holds(female, h))) return true;
        for (int k = 0; k < b.pins && a.pin_face == b.pin_face; ++k)
            if ((h - hole(b, k)).norm() < tail_hole + p.holeWeb) return true;
    }
    return false;
}

// Whether the segment has a stretch inside the box; running along its border does not count.
bool enters(const vec2& a, const vec2& b, const box& x)
{
    const vec2 side{-x.dir.y(), x.dir.x()};
    double from = 0;
    double to = 1;
    for (const auto& [axis, half] : {std::pair{x.dir, x.half_length - on_border}, std::pair{side, x.half_width - on_border}}) {
        const double at = (a - x.centre).dot(axis);
        const double d = (b - a).dot(axis);
        if (std::abs(d) < 1e-12) {
            if (std::abs(at) >= half) return false;
            continue;
        }
        from = std::max(from, std::min((-half - at) / d, (half - at) / d));
        to = std::min(to, std::max((-half - at) / d, (half - at) / d));
    }
    return from < to;
}

bool lies_on(const box& b, const face& f)
{
    for (int k = 0; k < f.corners(); ++k)
        if (enters(f.flat[k], f.flat[(k + 1) % f.corners()], b)) return false;
    return inside(f, b.centre);
}

bool on_its_tiles(const net& net, const pogo_connector& c, const params& p)
{
    const auto [male, female] = housings_of(c, p, 0);
    return lies_on(male, net.faces[c.pin_face]) && lies_on(female, net.faces[c.pad_face]);
}

constexpr int interval_samples = 200;
constexpr double interval_tolerance = 1e-4;
constexpr double shift_step = 0.25;  // mm between tried group centres
constexpr double same_size = 0.01;  // of the larger tile's area
constexpr double max_dihedral = 170 * M_PI / 180;  // flatter joints would need a spacer over 45 mm high

using intervals = std::vector<std::pair<double, double>>;

double pad_t(const orientation& o, double t) { return o.pad_on_a ? t : 1 - t; }

bool closes(const net& net, const orientation& o, double t, const params& p)
{
    return make_pair(net, o.pin_face, o.pin_side, o.pad_face, o.pad_side, pad_t(o, t), o.closing_face, o.jg, p).has_value();
}

// Bisects towards the boundary between a closing t and a failing one; returns the closing side.
double refine(const net& net, const orientation& o, double good, double bad, const params& p)
{
    while (std::abs(good - bad) > interval_tolerance) {
        const double mid = (good + bad) / 2;
        (closes(net, o, mid, p) ? good : bad) = mid;
    }
    return good;
}

intervals sweep(const net& net, const orientation& o, const params& p)
{
    const double lo = p.pogoCornerInset / o.length;
    const double hi = 1 - lo;
    intervals out;
    if (lo >= hi) return out;
    const auto sample = [&](int i) { return lo + (hi - lo) * i / (interval_samples - 1); };
    int start = -1;
    for (int i = 0; i <= interval_samples; ++i) {
        const bool ok = i < interval_samples && closes(net, o, sample(i), p);
        if (ok && start < 0) start = i;
        if (ok || start < 0) continue;
        const double a = start == 0 ? lo : refine(net, o, sample(start), sample(start - 1), p);
        const double b = i == interval_samples ? hi : refine(net, o, sample(i - 1), sample(i), p);
        if (b > a) out.emplace_back(a, b);
        start = -1;
    }
    return out;
}

double measure(const intervals& iv)
{
    double sum = 0;
    for (const auto& [a, b] : iv) sum += b - a;
    return sum;
}

struct closing_side {
    orientation o;
    intervals spans;
};

double tile_area(const face& f)
{
    double twice = 0;
    for (std::size_t i = 0; i < f.flat.size(); ++i) {
        const vec2& a = f.flat[i];
        const vec2& b = f.flat[(i + 1) % f.flat.size()];
        twice += a.x() * b.y() - a.y() * b.x();
    }
    return std::abs(twice) / 2;
}

// Both ways to share the halves out, the one with the longer closing span first; none if neither closes. On a tie
// the female half goes on the larger tile. Of two alike, on the parent at a hinge and on the face that moves at a seam.
std::vector<closing_side> closing_sides(const net& net, const joint& j, const params& p)
{
    const double length = net.faces[j.face_a].side_length(j.side_a);
    const double dihedral = dihedral_angle(net, j);
    if (dihedral > max_dihedral) return {};
    const joint_geometry jg = pogo_geometry(dihedral, p);
    const int closing = net.closing_fold(j.face_a, j.face_b);
    const bool b_moves = closing < 0 || net.in_subtree(j.face_b, closing);
    const double area_a = tile_area(net.faces[j.face_a]);
    const double area_b = tile_area(net.faces[j.face_b]);
    const bool alike = std::abs(area_a - area_b) < same_size * std::max(area_a, area_b);
    const bool first = alike ? b_moves == j.hinge : area_a > area_b;
    std::vector<closing_side> out;
    for (const bool pad_on_a : {first, !first}) {
        closing_side side{pad_on_a ? orientation{j.face_b, j.face_a, j.side_a, j.side_b, true, closing, length, jg}
                                   : orientation{j.face_a, j.face_b, j.side_b, j.side_a, false, closing, length, jg}, {}};
        side.spans = sweep(net, side.o, p);
        std::sort(side.spans.begin(), side.spans.end(), [](const auto& a, const auto& b) { return a.second - a.first > b.second - b.first; });
        out.push_back(std::move(side));
    }
    if (measure(out[1].spans) > measure(out[0].spans) + 1e-9) std::swap(out[0], out[1]);
    return out;
}

// Rows of `count` housings spaced along the joint, centred in the interval moved by `shift` mm, or nothing if
// they do not fit.
std::optional<std::vector<std::vector<pogo_pair>>> make_group(const net& net, int count, int pins,
                                                              const orientation& o,
                                                              const std::pair<double, double>& iv, double shift,
                                                              const params& p)
{
    const double L = o.length;
    const double housing = pogo_housing_length(pins, p);
    const double step = housing + p.pogoConnectorGap;
    const double pin_span = (count - 1) * step + (pins - 1) * p.pogoPitch;
    const double housing_span = (count - 1) * step + housing;
    const double lo = std::max(iv.first * L + pin_span / 2, p.pogoCornerInset + housing_span / 2);
    const double hi = std::min(iv.second * L - pin_span / 2, L - p.pogoCornerInset - housing_span / 2);
    if (lo > hi) return std::nullopt;
    const double centre = std::clamp((iv.first + iv.second) * L / 2, lo, hi) + shift;
    if (centre < lo - 1e-9 || centre > hi + 1e-9) return std::nullopt;
    std::vector<std::vector<pogo_pair>> rows;
    for (int k = 0; k < count; ++k) {
        const double along = centre + (k - (count - 1) / 2.0) * step;
        auto row = make_row(net, pins, o, o.pad_on_a ? along : L - along, p);
        if (!row) return std::nullopt;
        rows.push_back(std::move(*row));
    }
    return rows;
}

// Largest group of up to max_count that fits one interval and keeps clear of housings already placed; off
// centre only if the centred group crowds a corner or another housing.
std::vector<pogo_connector> place_joint(const net& net, const closing_side& way, int joint_id, int pins, int max_count,
                                        const std::vector<pogo_connector>& placed,
                                        std::vector<std::vector<pogo_pair>>& rows_out, const params& p)
{
    const orientation& o = way.o;
    const auto clear = [&](const pogo_connector& c) {
        return on_its_tiles(net, c, p) && std::none_of(placed.begin(), placed.end(), [&](const pogo_connector& other) {
            return pogo_clash(c, other, p);
        });
    };
    for (int count = max_count; count > 0; --count)
        for (const auto& range : way.spans)
            for (int step = 0; step * shift_step <= o.length; ++step)
                for (const double shift : {step * shift_step, -step * shift_step}) {
                    auto rows = make_group(net, count, pins, o, range, shift, p);
                    if (!rows) continue;
                    std::vector<pogo_connector> shapes;
                    for (const auto& row : *rows) shapes.push_back(shape_of(net, joint_id, row, o, p));
                    if (!std::all_of(shapes.begin(), shapes.end(), clear)) continue;
                    rows_out = std::move(*rows);
                    return shapes;
                }
    return {};
}

}  // namespace

vec3 folded_normal(const face& f) { return f.rotation * vec3::UnitZ(); }

joint_geometry pogo_geometry(double dihedral, const params& p)
{
    joint_geometry g;
    g.dihedral = dihedral;
    g.riser_angle = M_PI - dihedral;
    g.standoff = p.pogoStandoff;
    g.pad_setback = std::max(p.pogoPadSetback, p.pogoHousingWidth / 2);
    // far enough in that the male back corner nearest the joint stays above the pin tile
    if (dihedral > 0 && dihedral < M_PI / 2)
        g.pad_setback = std::max(g.pad_setback, p.pogoHousingWidth / 2 + (p.pogoStandoff + p.pogoMaleHeight) / std::tan(dihedral));
    // an obtuse joint lifts the female housing on a spacer so the male one stays on its tile
    if (dihedral > M_PI / 2 && dihedral < M_PI)
        g.standoff = std::max(g.standoff, (p.pogoHousingWidth / 2 - g.pad_setback * std::cos(dihedral)) / std::sin(dihedral));
    g.pin_setback = g.pad_setback * std::cos(dihedral) + g.standoff * std::sin(dihedral);
    g.tail_setback = g.pin_setback + p.pogoMaleHeight * std::sin(dihedral);
    const double lean = p.pogoHousingWidth / 2 * std::cos(dihedral);
    const double low_edge = g.tail_setback - lean;  // of the housing's back, the one next to the pin tile
    const bool covered = low_edge > g.tail_setback - tail_hole / 2;
    g.hole_setback = covered ? low_edge + p.pogoConnectorGap + tail_hole / 2 : g.tail_setback;
    g.male_from = g.pin_setback - std::abs(lean);
    g.housing_to = g.tail_setback + std::abs(lean);
    g.male_to = std::max(g.housing_to, g.hole_setback + tail_hole / 2);
    return g;
}

double dihedral_angle(const net& net, const joint& j)
{
    const face& a = net.faces[j.face_a];
    const face& b = net.faces[j.face_b];
    const vec3 ua = a.rotation * lift(inward_normal(a, j.side_a));
    const vec3 ub = b.rotation * lift(inward_normal(b, j.side_b));
    const double angle = std::atan2(-folded_normal(a).dot(ub), ua.dot(ub));
    return angle < 0 ? angle + 2 * M_PI : angle;
}

std::vector<joint> net_joints(const net& net)
{
    std::vector<joint> out;
    for (const seam& s : net.seams) out.push_back({s.face_a, s.side_a, s.face_b, s.side_b, false});
    for (const face& f : net.faces)
        if (f.hinge_side) {
            const face_side& h = f.sides[*f.hinge_side];
            out.push_back({h.partner_face, h.partner_side, f.id, *f.hinge_side, true});
        }
    return out;
}

double pogo_housing_length(int pins, const params& p) { return (pins - 1) * p.pogoPitch + 2 * p.pogoHousingEnd; }

double pogo_female_length(int pins, const params& p) { return (pins - 1) * p.pogoPitch + 2 * p.pogoFemaleEnd; }

pogo_set pogo_candidates(const net& net, const params& p)
{
    const std::vector<joint> joints = net_joints(net);
    std::vector<std::vector<closing_side>> ways;
    for (const joint& j : joints) ways.push_back(closing_sides(net, j, p));
    std::vector<pogo_connector> placed;
    std::vector<std::vector<pogo_pair>> placed_rows;
    const auto at_joint = [&](int s) {
        std::vector<pogo_connector> out;
        std::copy_if(placed.begin(), placed.end(), std::back_inserter(out), [&](const pogo_connector& c) { return c.seam == s; });
        return out;
    };
    const auto place = [&](int s, std::size_t way, const std::vector<pogo_connector>& clear_of) {
        if (way >= ways[s].size()) return;
        std::vector<std::vector<pogo_pair>> rows;
        const int pins = s < static_cast<int>(p.pogoPins.size()) ? p.pogoPins[s] : p.pogoPins.back();
        const std::vector<pogo_connector> shapes = place_joint(net, ways[s][way], s, pins, 1, clear_of, rows, p);
        for (std::size_t k = 0; k < shapes.size(); ++k) {
            placed.push_back(shapes[k]);
            placed_rows.push_back(std::move(rows[k]));
        }
    };
    // From the middle towards an end, as far as it takes to be out of the way of these.
    const auto place_beside = [&](int s, const closing_side& way, double end, const std::vector<pogo_connector>& others) {
        const int pins = s < static_cast<int>(p.pogoPins.size()) ? p.pogoPins[s] : p.pogoPins.back();
        for (int step = 1; step * shift_step <= way.o.length; ++step)
            for (const auto& range : way.spans) {
                auto rows = make_group(net, 1, pins, way.o, range, end * step * shift_step, p);
                if (!rows) continue;
                const pogo_connector c = shape_of(net, s, rows->front(), way.o, p);
                if (!on_its_tiles(net, c, p)) continue;
                if (std::any_of(others.begin(), others.end(), [&](const pogo_connector& d) { return pogo_clash(c, d, p); })) continue;
                placed.push_back(c);
                placed_rows.push_back(std::move(rows->front()));
                return;
            }
    };
    const int count = static_cast<int>(joints.size());
    // one housing on every joint before any joint takes a second
    for (int round = 0; round < p.pogoCandidatesPerJoint; ++round) {
        for (int s = 0; s < count; ++s) place(s, 0, placed);
        if (round > 0) continue;
        // the halves change places only where a joint would go without
        for (int s = 0; s < count; ++s)
            if (at_joint(s).empty()) place(s, 1, placed);
    }
    // a joint that the others leave no room gets one that rules some of them out
    for (int s = 0; s < count; ++s)
        for (const std::size_t way : {0, 1})
            if (at_joint(s).empty()) place(s, way, {});
    // and one where all rule out some at other joints gets more beside those
    const std::vector<pogo_connector> first = placed;
    for (int s = 0; s < count; ++s) {
        const std::vector<pogo_connector> mine = at_joint(s);
        std::vector<pogo_connector> others;
        std::copy_if(first.begin(), first.end(), std::back_inserter(others), [&](const pogo_connector& d) {
            return d.seam != s && std::any_of(mine.begin(), mine.end(), [&](const pogo_connector& c) { return pogo_clash(c, d, p); });
        });
        const bool in_need = std::all_of(mine.begin(), mine.end(), [&](const pogo_connector& c) {
            return std::any_of(others.begin(), others.end(), [&](const pogo_connector& d) { return pogo_clash(c, d, p); });
        });
        if (!in_need) continue;
        for (const closing_side& way : ways[s])
            for (const double end : {1.0, -1.0}) place_beside(s, way, end, others);
    }
    std::vector<std::size_t> order(placed.size());
    std::iota(order.begin(), order.end(), 0);
    std::stable_sort(order.begin(), order.end(), [&](std::size_t a, std::size_t b) { return placed[a].seam < placed[b].seam; });
    pogo_set out;
    for (const std::size_t k : order) commit(placed[k], std::move(placed_rows[k]), out);
    return out;
}

int max_pins(const net& net, const joint& j, const params& p)
{
    const std::vector<closing_side> ways = closing_sides(net, j, p);
    std::vector<std::vector<pogo_pair>> rows;
    for (int pins = most_pins; pins >= fewest_pins; --pins)
        for (const closing_side& way : ways)
            if (!place_joint(net, way, 0, pins, 1, {}, rows, p).empty()) return pins;
    return 0;
}

std::vector<std::pair<double, double>> closing_intervals(const net& net, const joint& j, const params& p)
{
    const std::vector<closing_side> ways = closing_sides(net, j, p);
    return ways.empty() ? intervals{} : ways.front().spans;
}

bool pogo_overlap(const pogo_connector& a, const pogo_connector& b, const params& p)
{
    return housings_overlap(a, b, p, 0);
}

bool pogo_clash(const pogo_connector& a, const pogo_connector& b, const params& p)
{
    return housings_overlap(a, b, p, p.pogoConnectorGap / 2) || tails_crowd(a, b, p) || tails_crowd(b, a, p);
}

bool pogo_covers(const pogo_connector& c, int face, const vec2& q, double margin, const params& p)
{
    const box male{c.male_centre, c.male_dir, c.length / 2 + margin, c.male_width / 2 + margin};
    return (face == c.pin_face && holds(male, q)) || (face == c.pad_face && holds(housings_of(c, p, margin)[1], q));
}

}  // namespace chitos
