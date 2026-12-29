#ifndef CHITOS_CABLES_HPP
#define CHITOS_CABLES_HPP

#include <functional>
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

// Margin a cable's centre keeps off tile edges and part bodies.
double cable_margin(const params& p);

// What parts put in a cable's way on one side of a face: bodies, cells and unwired pads on top, unwired legs below.
std::vector<obstacle> part_obstacles(const board& b, int face, layer_side side);

// The same face with every candidate housing (pogo.hpp) cut from the underside, for cables that must
// pass no housing whichever are chosen.
face_sides clear_of_housings(const board& b, face_sides fs);

// From each side of a face to its printed tile, so that folded neighbours do not meet.
std::vector<double> side_gaps(const net& net, int face);

// A face's tile as printed, side_gaps smaller. The app draws and prints the same from the faces' plates.
polygon printed_tile(const net& net, int face);

// Part pad outlines on a face, in face coordinates.
std::vector<polygon> pad_outlines(const board& b, int face);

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
        int to{};
        double length{};
        std::vector<vec2> pass_holes;  // pass-through holes along the piece, in order
        layer_side side{layer_side::top};  // side the piece starts on
        double toll{};                 // cost on top, for the cables it is in the way of
    };
    std::vector<vec2> pos;          // per node
    std::vector<layer_side> side;   // side a cable is on when it leaves this node (out) or arrives (in)
    std::vector<char> is_hole;      // slot nodes (a bend there is a hole)
    std::vector<std::vector<arc>> out;
    std::vector<std::vector<std::pair<int, int>>> in;  // per node, the (node, index in its out) of arcs to it
    std::vector<int> start_of;      // per solder point: node a cable starts from
    std::vector<int> end_of;        // per solder point: node a cable ends at
    std::vector<int> solder_node;   // per solder point: board graph node
};

// One hole slot per pogo end on the face, just outside its housing towards the face centre (every other
// pin a wire pitch further), so a cable reaches the pin's tail from underneath past no other pin.
std::vector<vec2> pin_approach_slots(const face_sides& fs, const board& b, const params& p);

cable_graph build_cable_graph(const face_sides& fs, const std::vector<vec2>& slots,
                              const std::vector<solder_point>& points, const params& p);

// Whether two cables on one face cannot both be laid: they touch on one side, or their holes are too close.
bool cables_clash(const cable_candidate& x, const cable_candidate& y, const params& p);

// Puts a toll on every arc for each of these cables of its face that it clashes with, so that new cables keep clear
// of them where they can.
void keep_off(cable_graph& g, const std::vector<cable_candidate>& cables, const params& p);

// Up to params::cableCandidates cables from solder point a to b (indices into the points the graph was built
// from), at most params::maxCableHoles holes: the cheapest at wLen per mm plus wHole per hole, then others that
// keep off the lines and holes of those before.
std::vector<cable_candidate> cable_candidates(const cable_graph& g, int face, int a, int b, const params& p);

// The same without the arcs that are closed, given costs_to(g, b, p).
using arc_test = std::function<bool(int node, int arc)>;  // an index into cable_graph::out, and one into that
std::vector<cable_candidate> cable_candidates(const cable_graph& g, int face, int a, int b, const params& p, const arc_test& closed,
                                              const std::vector<double>& to_goal);

// The cheapest way from every node to solder point b.
std::vector<double> costs_to(const cable_graph& g, int b, const params& p);

// One arc as a cable of its own, from and to -1 where it does not end at a solder point.
cable_candidate cable_piece(const cable_graph& g, int node, int arc);

}  // namespace chitos

#endif  // CHITOS_CABLES_HPP
