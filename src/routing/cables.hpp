#ifndef CHITOS_CABLES_HPP
#define CHITOS_CABLES_HPP

#include <array>
#include <cstdint>
#include <utility>
#include <vector>

#include "routing/board.hpp"
#include "geometry/freespace.hpp"
#include "routing/graph.hpp"

// Candidate cables on one face: straight one-side segments joined at holes.
namespace chitos {

struct face_sides {
    int face{};
    polygon tile;
    polygon plate;  // the tile as printed
    region top;     // tile less parts and unwired pads grown by the cable margin, open around wired pads
    region bottom;  // tile less unwired legs; candidate housings are handled as conflicts
    triangulation top_tri;
    std::vector<corner> top_corners;
    std::vector<polygon> pads;  // part pads and legs: soldered, never drilled
    std::vector<polygon> courtyards;  // never drilled either
};

// The same face with every candidate housing (pogo.hpp) cut from the underside, for cables that must
// pass no housing whichever are chosen.
face_sides clear_of_housings(const board& b, face_sides fs);

// From each side of a face to its printed tile, so that folded neighbours do not meet.
std::vector<double> side_gaps(const net& net, int face);

// A face's tile as printed, side_gaps smaller. The app draws and prints the same from the faces' plates.
polygon printed_tile(const net& net, int face);

// Whether q lies outside every ring by at least clearance.
bool clear_of(const std::vector<polygon>& rings, const vec2& q, double clearance);

// Whether q lies outside every pad on the face by at least clearance.
bool clear_of_pads(const board& b, int face, const vec2& q, double clearance);

face_sides face_free_space(const board& b, int face);

// A cable end: a pad or pogo end, reached on its side.
struct solder_point {
    int node{};  // board graph node
    vec2 pos{vec2::Zero()};
    layer_side side{layer_side::top};
};

struct cable_segment {
    vec2 a{vec2::Zero()};
    vec2 b{vec2::Zero()};
    layer_side side{layer_side::top};
};

struct cable_candidate {
    int face{};
    int from{};  // board graph nodes of its two solder points
    int to{};
    std::vector<vec2> holes;              // in order from `from`
    std::vector<cable_segment> segments;  // holes.size() + 1 of them
    double length{};
};

// Hole slots on the bisector of each top corner the taut paths between these points bend at
// (corridors and funnel over the top triangulation), slot k at hole radius + holeWeb + k wire pitches,
// k < holeSlots, kept only where a hole fits: inside both sides' free space and holeWeb off the printed edge.
std::vector<vec2> hole_slots(const face_sides& fs, const std::vector<solder_point>& points, const params& p);

// Directed graph of straight one-side cable pieces between solder points and hole slots. A cable
// enters a slot on one side and leaves on the other; a solder point only starts or ends a cable.
// Straight pieces may carry one or two pass-through holes where the side must change without a bend.
struct cable_graph {
    struct arc {
        int from{};
        int to{};
        double length{};
        int passes{};
        std::array<vec2, 2> pass_holes;    // the first `passes` of them, along the piece
        layer_side side{layer_side::top};  // side the piece starts on
    };
    struct step {
        double cost{};  // of the arc and the hole it leads into, with a toll for the cables it is in the way of
        int to{};
        int shape{};    // the same for an arc and its way back
    };
    std::vector<vec2> pos;       // per node, two for each slot and solder point
    std::vector<char> is_hole;   // one node per side a cable can come to a slot on
    std::vector<arc> arcs;       // by the node they leave
    std::vector<step> steps;     // per arc
    std::vector<int> shapes;     // an arc of each
    std::vector<int> first_out;  // per node, its first arc, and an end
    std::vector<int> in;         // arcs by the node they lead to
    std::vector<int> first_in;   // per node, its first place in `in`, and an end
    std::vector<int> start_of;     // per solder point: node a cable starts from
    std::vector<int> end_of;       // per solder point: node a cable ends at
    std::vector<int> solder_node;  // per solder point: board graph node
    mutable std::vector<std::vector<double>> to_goal;  // per solder point, the cheapest way to it from every node once asked for
};

// One hole slot per pogo end on the face, just outside its housing towards the face centre (every other
// pin a wire pitch further), so a cable reaches the pin's tail from underneath past no other pin.
std::vector<vec2> pin_approach_slots(const face_sides& fs, const board& b, const params& p);

cable_graph build_cable_graph(const face_sides& fs, const std::vector<vec2>& slots,
                              const std::vector<solder_point>& points, const params& p);

// Whether two cables on one face cannot both be laid: they touch on one side, or their holes are too close.
bool cables_clash(const cable_candidate& x, const cable_candidate& y, const params& p);

// Puts a toll on every arc for each of these cables of its face that it clashes with, so that new cables keep clear
// of them where they can. Earlier tolls go.
void keep_off(cable_graph& g, const std::vector<cable_candidate>& cables, const params& p);

// Up to params::cableCandidates cables from solder point a to b (indices into the points the graph was built
// from), at most params::maxCableHoles holes: the cheapest at wLen per mm plus wHole per hole, then others that
// keep off the lines and holes of those before.
std::vector<cable_candidate> cable_candidates(const cable_graph& g, int face, int a, int b, const params& p);

// Some of a graph's shapes.
class shape_set {
public:
    explicit shape_set(std::size_t shapes) : bits_((shapes + 63) / 64, 0) {}

    void add(std::size_t shape) { bits_[shape / 64] |= std::uint64_t{1} << (shape % 64); }
    void add(const shape_set& more)
    {
        for (std::size_t i = 0; i < bits_.size(); ++i) bits_[i] |= more.bits_[i];
    }
    bool has(std::size_t shape) const { return (bits_[shape / 64] >> (shape % 64) & 1) != 0; }

private:
    std::vector<std::uint64_t> bits_;
};

// Weighted price of a cable's length and holes.
double cable_cost(const cable_candidate& c, const params& p);

struct cable_path {
    cable_candidate cable;
    std::vector<int> shapes;
};

// Up to `want` such cables with their shapes, none of them closed.
std::vector<cable_path> cable_paths(const cable_graph& g, int face, int a, int b, int want, const params& p, const shape_set* closed = nullptr);

// An arc of this shape as a cable of its own, with the holes at its ends, from and to -1 where it does not end at a
// solder point.
cable_candidate cable_piece(const cable_graph& g, int shape);

}  // namespace chitos

#endif  // CHITOS_CABLES_HPP
