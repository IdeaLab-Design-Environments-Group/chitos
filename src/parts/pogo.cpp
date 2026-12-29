#include "parts/pogo.hpp"
#include "geometry/plane.hpp"

#include <algorithm>
#include <array>
#include <cmath>
#include <limits>
#include <optional>
#include <utility>

#include <Eigen/Geometry>

namespace chitos {

namespace {

constexpr int fewest_pins = 2;  // EDAC MPM/MPF VB0
constexpr int most_pins = 5;

vec2 left_of(const vec2& d) { return {-d.y(), d.x()}; }

// Faces are CCW, so the interior is on the left.
vec2 inward_normal(const face& f, int side) { return left_of((f.flat[(side + 1) % f.corners()] - f.flat[side]).normalized()); }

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
    for (int k = 0; k < f.corners(); ++k) least = std::min(least, segment_distance(p, f.flat[k], f.flat[(k + 1) % f.corners()]));
    return least;
}

// Unit normal of the face's top side in the folded pose.
vec3 folded_normal(const face& f) { return f.rotation * vec3::UnitZ(); }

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

using span = std::pair<double, double>;

// Which tile of a joint carries the pins, and where it closes then.
struct closing_way {
    int pin_face{};
    int pin_side{};
    int pad_face{};
    int pad_side{};
    bool pad_on_a{};
    int closing_face{};  // whose fold closes the joint; -1 between sheets, where the motion is along the pins
    double length{};     // of the joint
    joint_geometry jg;
    vec2 pin_inward;  // from the joint into the tile
    vec2 pad_inward;
    std::vector<span> spans;  // where a pin closes, 0 to 1 along side_a, longest first
};

// The pin whose pad is at t along the pad face's side, if it closes.
std::optional<pogo_pair> make_pair(const net& net, const closing_way& w, double t, const params& p)
{
    const face& pf = net.faces[w.pin_face];
    const face& qf = net.faces[w.pad_face];
    pogo_pair q;
    q.pin_face = w.pin_face;
    q.pad_face = w.pad_face;
    q.pad = qf.side_point(w.pad_side, t) + w.jg.pad_setback * w.pad_inward;
    if (!inside(qf, q.pad)) return std::nullopt;
    q.meet = qf.to_folded(q.pad);

    // pins come from the inner side and press straight down onto the pad
    const vec3 axis = -folded_normal(qf);
    q.base = q.meet + axis * w.jg.standoff;
    const vec3 pin_normal = folded_normal(pf);
    const auto height = [&](const vec3& x) { return -pin_normal.dot(x - pf.folded[0]); };  // on the inner side of the pin tile
    if (height(q.base) <= 0) return std::nullopt;
    // the male housing, back corners included, stays on the inner side of the pin tile
    const vec3 across = qf.rotation * lift(w.pad_inward) * (p.pogoHousingWidth / 2);
    const vec3 back = q.base + axis * p.pogoMaleHeight;
    if (height(back + across) < -flush || height(back - across) < -flush) return std::nullopt;
    q.riser = height(back);
    const vec3 foot = back + pin_normal * q.riser;
    q.lead = w.jg.hole_setback - w.jg.tail_setback;
    q.pin = (pf.rotation.transpose() * (foot - pf.offset)).head<2>() + q.lead * w.pin_inward;
    if (!inside(pf, q.pin) || edge_distance(pf, q.pin) < p.holeEdgeClearance) return std::nullopt;

    if (w.closing_face < 0) return q;
    // motion of the closing fold, relative to the faces already in place
    const vec3 v = hinge_velocity(net, net.faces[w.closing_face], q.meet);
    q.axis_angle = std::acos(std::min(1.0, std::abs(v.normalized().dot(axis))));
    if (q.axis_angle > p.pogoMaxAxisAngle) return std::nullopt;
    return q;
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
        return x.half_length * std::abs(x.dir.dot(n)) + x.half_width * std::abs(left_of(x.dir).dot(n));
    };
    for (const vec2& n : {a.dir, left_of(a.dir), b.dir, left_of(b.dir)})
        if (std::abs(d.dot(n)) > reach(a, n) + reach(b, n)) return false;
    return true;
}

bool holds(const box& b, const vec2& q)
{
    const vec2 r = q - b.centre;
    return std::abs(r.dot(b.dir)) <= b.half_length && std::abs(cross2(r, b.dir)) <= b.half_width;
}

std::array<box, 2> housings_of(const pogo_connector& c, const params& p, double margin)
{
    vec2 away = left_of(c.male_dir);
    if (away.dot(c.male_holes - c.male_centre) < 0) away = -away;
    const vec2 male = c.male_centre - away * ((c.male_width - c.male_housing) / 2);
    return {box{male, c.male_dir, c.length / 2 + margin, c.male_housing / 2 + margin},
            box{c.female_centre, c.female_dir, c.female_length / 2 + margin, p.pogoFemaleWidth / 2 + margin}};
}

// Whether housings of a and b on one face come within gap of each other.
bool housings_crowd(const pogo_connector& a, const pogo_connector& b, const params& p, double gap)
{
    const std::array<box, 2> of_a = housings_of(a, p, gap / 2);
    const std::array<box, 2> of_b = housings_of(b, p, gap / 2);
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
    double from = 0;
    double to = 1;
    for (const auto& [axis, half] : {std::pair{x.dir, x.half_length - on_border}, std::pair{left_of(x.dir), x.half_width - on_border}}) {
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

constexpr int interval_samples = 200;
constexpr double interval_tolerance = 1e-4;
constexpr double shift_step = 0.25;  // mm between tried housing centres
constexpr double same_size = 0.01;  // of the larger tile's area
constexpr double max_dihedral = 170 * M_PI / 180;  // flatter joints would need a spacer over 45 mm high

bool closes(const net& net, const closing_way& w, double t, const params& p)
{
    return make_pair(net, w, w.pad_on_a ? t : 1 - t, p).has_value();
}

// Bisects towards the boundary between a closing t and a failing one; returns the closing side.
double refine(const net& net, const closing_way& w, double good, double bad, const params& p)
{
    while (std::abs(good - bad) > interval_tolerance) {
        const double mid = (good + bad) / 2;
        (closes(net, w, mid, p) ? good : bad) = mid;
    }
    return good;
}

std::vector<span> sweep(const net& net, const closing_way& w, const params& p)
{
    const double lo = p.pogoCornerInset / w.length;
    const double hi = 1 - lo;
    std::vector<span> out;
    if (lo >= hi) return out;
    const auto sample = [&](int i) { return lo + (hi - lo) * i / (interval_samples - 1); };
    int start = -1;
    for (int i = 0; i <= interval_samples; ++i) {
        const bool ok = i < interval_samples && closes(net, w, sample(i), p);
        if (ok && start < 0) start = i;
        if (ok || start < 0) continue;
        const double a = start == 0 ? lo : refine(net, w, sample(start), sample(start - 1), p);
        const double b = i == interval_samples ? hi : refine(net, w, sample(i - 1), sample(i), p);
        if (b > a) out.emplace_back(a, b);
        start = -1;
    }
    std::sort(out.begin(), out.end(), [](const span& a, const span& b) { return a.second - a.first > b.second - b.first; });
    return out;
}

double measure(const std::vector<span>& spans)
{
    double sum = 0;
    for (const auto& [a, b] : spans) sum += b - a;
    return sum;
}

// Both ways to share the halves out, the one with the longer closing span first; none if neither closes. On a tie
// the female half goes on the larger tile. Of two alike, on the parent at a hinge and on the face that moves at a seam.
std::vector<closing_way> closing_ways(const net& net, const joint& j, const params& p)
{
    const double dihedral = dihedral_angle(net, j);
    if (dihedral > max_dihedral) return {};
    const double length = net.faces[j.face_a].side_length(j.side_a);
    const joint_geometry jg = pogo_geometry(dihedral, p);
    const int closing = net.closing_fold(j.face_a, j.face_b);
    const bool b_moves = closing < 0 || net.in_subtree(j.face_b, closing);
    const double area_a = ring_area(net.faces[j.face_a].flat);
    const double area_b = ring_area(net.faces[j.face_b].flat);
    const bool alike = std::abs(area_a - area_b) < same_size * std::max(area_a, area_b);
    const bool first = alike ? b_moves == j.hinge : area_a > area_b;
    std::vector<closing_way> out;
    for (const bool pad_on_a : {first, !first}) {
        closing_way w{j.face_a, j.side_a, j.face_b, j.side_b, pad_on_a, closing, length, jg, {}, {}, {}};
        if (pad_on_a) {
            std::swap(w.pin_face, w.pad_face);
            std::swap(w.pin_side, w.pad_side);
        }
        w.pin_inward = inward_normal(net.faces[w.pin_face], w.pin_side);
        w.pad_inward = inward_normal(net.faces[w.pad_face], w.pad_side);
        w.spans = sweep(net, w, p);
        out.push_back(std::move(w));
    }
    if (measure(out[1].spans) > measure(out[0].spans) + 1e-9) std::swap(out[0], out[1]);
    return out;
}

// A connector and its pins, not numbered yet.
struct placement {
    pogo_connector connector;
    std::vector<pogo_pair> row;
};

// Housings in the middle of a closing span, moved by `shift` mm along the joint; nothing if they do not fit.
std::optional<placement> make_placement(const net& net, const closing_way& w, const span& at, int joint_id, int pins, double shift,
                                        const params& p)
{
    const double half_row = (pins - 1) * p.pogoPitch / 2;
    const double half_housing = pogo_housing_length(pins, p) / 2;
    const double lo = std::max(at.first * w.length + half_row, p.pogoCornerInset + half_housing);
    const double hi = std::min(at.second * w.length - half_row, w.length - p.pogoCornerInset - half_housing);
    if (lo > hi) return std::nullopt;
    const double centre = std::clamp((at.first + at.second) * w.length / 2, lo, hi) + shift;
    if (centre < lo - 1e-9 || centre > hi + 1e-9) return std::nullopt;

    placement out;
    const double along_pad_side = w.pad_on_a ? centre : w.length - centre;
    for (int k = 0; k < pins; ++k) {
        auto q = make_pair(net, w, (along_pad_side + (k - (pins - 1) / 2.0) * p.pogoPitch) / w.length, p);
        if (!q) return std::nullopt;
        out.row.push_back(*q);
    }
    pogo_connector& c = out.connector;
    c.seam = joint_id;
    c.pins = pins;
    c.pin_face = w.pin_face;
    c.pad_face = w.pad_face;
    c.length = pogo_housing_length(pins, p);
    c.female_length = (pins - 1) * p.pogoPitch + 2 * p.pogoFemaleEnd;
    c.male_width = w.jg.male_to - w.jg.male_from;
    c.male_housing = w.jg.housing_to - w.jg.male_from;
    c.standoff = w.jg.standoff;
    c.male_dir = (out.row.back().pin - out.row.front().pin).normalized();
    c.female_dir = (out.row.back().pad - out.row.front().pad).normalized();
    for (const pogo_pair& q : out.row) {
        c.male_holes += q.pin / pins;
        c.female_centre += q.pad / pins;
    }
    const double from_holes = (w.jg.male_from + w.jg.male_to) / 2 - w.jg.hole_setback;
    c.male_centre = c.male_holes + w.pin_inward * from_holes;

    const auto [male, female] = housings_of(c, p, 0);
    if (!lies_on(male, net.faces[c.pin_face]) || !lies_on(female, net.faces[c.pad_face])) return std::nullopt;
    return out;
}

bool clashes(const pogo_connector& c, const std::vector<pogo_connector>& others, const params& p)
{
    return std::any_of(others.begin(), others.end(), [&](const pogo_connector& d) { return pogo_clash(c, d, p); });
}

// Clear of the others; off centre only if the middle crowds a corner or another housing.
std::optional<placement> place(const net& net, const closing_way& w, int joint_id, int pins, const std::vector<pogo_connector>& others,
                               const params& p)
{
    for (const span& at : w.spans)
        for (int step = 0; step * shift_step <= w.length; ++step)
            for (const double shift : {step * shift_step, -step * shift_step})
                if (auto h = make_placement(net, w, at, joint_id, pins, shift, p); h && !clashes(h->connector, others, p)) return h;
    return std::nullopt;
}

// From the middle towards an end, as far as it takes to be clear of the others.
std::optional<placement> place_beside(const net& net, const closing_way& w, int joint_id, int pins, double end,
                                      const std::vector<pogo_connector>& others, const params& p)
{
    for (int step = 1; step * shift_step <= w.length; ++step)
        for (const span& at : w.spans)
            if (auto h = make_placement(net, w, at, joint_id, pins, end * step * shift_step, p); h && !clashes(h->connector, others, p))
                return h;
    return std::nullopt;
}

}  // namespace

joint_geometry pogo_geometry(double dihedral, const params& p)
{
    joint_geometry g;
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
    for (const face& f : net.faces)
        for (int k = 0; k < f.corners(); ++k) {
            const face_side& s = f.sides[k];
            if (s.kind == side_kind::seam && std::pair{f.id, k} < std::pair{s.partner_face, s.partner_side})
                out.push_back({f.id, k, s.partner_face, s.partner_side, false});
        }
    for (const face& f : net.faces)
        if (f.hinge_side) {
            const face_side& h = f.sides[*f.hinge_side];
            out.push_back({h.partner_face, h.partner_side, f.id, *f.hinge_side, true});
        }
    return out;
}

double pogo_housing_length(int pins, const params& p) { return (pins - 1) * p.pogoPitch + 2 * p.pogoHousingEnd; }

pogo_set pogo_candidates(const net& net, const params& p)
{
    const std::vector<joint> joints = net_joints(net);
    const int count = static_cast<int>(joints.size());
    std::vector<std::vector<closing_way>> ways;
    for (const joint& j : joints) ways.push_back(closing_ways(net, j, p));
    const auto pins_of = [&](int s) { return p.pogoPins[std::min<std::size_t>(s, p.pogoPins.size() - 1)]; };

    std::vector<std::vector<placement>> placed(joints.size());
    const auto connectors_where = [&](const auto& wanted) {
        std::vector<pogo_connector> out;
        for (const std::vector<placement>& at_joint : placed)
            for (const placement& h : at_joint)
                if (wanted(h.connector)) out.push_back(h.connector);
        return out;
    };
    const auto all_placed = [&] { return connectors_where([](const pogo_connector&) { return true; }); };
    const auto add = [&](int s, std::size_t way, const std::vector<pogo_connector>& others) {
        if (way >= ways[s].size()) return;
        if (auto h = place(net, ways[s][way], s, pins_of(s), others, p)) placed[s].push_back(std::move(*h));
    };
    // one housing on every joint before any joint takes a second
    for (int round = 0; round < p.pogoCandidatesPerJoint; ++round) {
        for (int s = 0; s < count; ++s) add(s, 0, all_placed());
        if (round > 0) continue;
        // the halves change places only where a joint would go without
        for (int s = 0; s < count; ++s)
            if (placed[s].empty()) add(s, 1, all_placed());
    }
    // a joint that the others leave no room gets one that rules some of them out
    for (int s = 0; s < count; ++s)
        for (const std::size_t way : {0, 1})
            if (placed[s].empty()) add(s, way, {});
    // and one where all rule out some at other joints gets more beside those
    std::vector<std::vector<placement>> beside(joints.size());
    for (int s = 0; s < count; ++s) {
        const std::vector<pogo_connector> in_the_way = connectors_where([&](const pogo_connector& d) {
            const auto clash = [&](const placement& h) { return pogo_clash(h.connector, d, p); };
            return d.seam != s && std::any_of(placed[s].begin(), placed[s].end(), clash);
        });
        const auto blocked = [&](const placement& h) { return clashes(h.connector, in_the_way, p); };
        if (!std::all_of(placed[s].begin(), placed[s].end(), blocked)) continue;
        for (const closing_way& w : ways[s])
            for (const double end : {1.0, -1.0})
                if (auto h = place_beside(net, w, s, pins_of(s), end, in_the_way, p)) beside[s].push_back(std::move(*h));
    }

    pogo_set out;
    for (int s = 0; s < count; ++s)
        for (std::vector<placement>* const from : {&placed[s], &beside[s]})
            for (placement& h : *from) {
                for (int k = 0; k < h.connector.pins; ++k) {
                    pogo_pair& q = h.row[k];
                    q.seam = s;
                    q.connector = static_cast<int>(out.connectors.size());
                    q.index = k;
                    h.connector.pairs.push_back(static_cast<int>(out.pairs.size()));
                    out.pairs.push_back(q);
                }
                out.connectors.push_back(std::move(h.connector));
            }
    return out;
}

int max_pins(const net& net, const joint& j, const params& p)
{
    const std::vector<closing_way> ways = closing_ways(net, j, p);
    for (int pins = most_pins; pins >= fewest_pins; --pins)
        for (const closing_way& w : ways)
            if (place(net, w, 0, pins, {}, p)) return pins;
    return 0;
}

bool pogo_clash(const pogo_connector& a, const pogo_connector& b, const params& p)
{
    return housings_crowd(a, b, p, p.pogoConnectorGap) || tails_crowd(a, b, p) || tails_crowd(b, a, p);
}

bool pogo_covers(const pogo_connector& c, int face, const vec2& q, double margin, const params& p)
{
    const box male{c.male_centre, c.male_dir, c.length / 2 + margin, c.male_width / 2 + margin};
    return (face == c.pin_face && holds(male, q)) || (face == c.pad_face && holds(housings_of(c, p, margin)[1], q));
}

}  // namespace chitos
