#ifndef CHITOS_POGO_HPP
#define CHITOS_POGO_HPP

#include <utility>
#include <vector>

#include "chitos/net.hpp"
#include "chitos/params.hpp"

// Magnetic pogo connectors across every joint between two faces, closing only in the folded pose. The female housing
// lies on one tile next to the seam. The male housing sits on a riser on the other tile, its face
// parallel to the female one when folded, so pins press straight down onto their pads.
namespace chitos {

inline constexpr double tail_hole = 0.8;  // mm across, for a male tail: EDAC's board layout for the MPM

// Where two faces meet: the seams, then the hinges.
struct joint {
    int face_a{};
    int side_a{};
    int face_b{};
    int side_b{};
    bool hinge{};
};

std::vector<joint> net_joints(const net& net);

// Connector section across one joint. A sharp joint moves the pads in until the male housing clears the pin
// tile; an obtuse one lifts the female housing on a spacer until the male one sits on its own tile.
struct joint_geometry {
    double dihedral{};     // inside angle between the two tiles when folded
    double riser_angle{};  // pin tile to male housing face
    double standoff{};  // pad tile to mating face: MPF height plus any spacer
    double pad_setback{};
    // from the joint along the pin tile, seen square on
    double pin_setback{};   // pins on the mating face
    double tail_setback{};  // tails on the back of the male housing
    double hole_setback{};  // their holes: straight below, or just clear of the housing where it would cover them
    double male_from{};     // nearest and furthest of the leaning housing and its tails
    double male_to{};
    double housing_to{};    // furthest of the housing alone
};

joint_geometry pogo_geometry(double dihedral, const params& p);

// Inside angle between the joint's two tiles in the folded pose.
double dihedral_angle(const net& net, const joint& j);

struct pogo_pair {
    int seam{};               // joint index into net_joints
    int connector{};
    int index{};              // pin position in its connector, along male_dir
    int pin_face{};
    vec2 pin{vec2::Zero()};   // flat, on pin_face: hole for the tail, joint_geometry::hole_setback from the joint
    int pad_face{};
    vec2 pad{vec2::Zero()};   // flat, on pad_face, the joint's pad_setback from the seam
    vec3 meet{vec3::Zero()};  // pin tip on pad, folded
    vec3 base{vec3::Zero()};  // pin root on the male housing face, folded; standoff above the pad
    double riser{};           // height of the tail's exit above pin_face, on its inner side
    double lead{};            // from straight below the exit out to the hole
    double axis_angle{};      // closing motion off the pin axis
};

struct pogo_connector {
    int seam{};  // joint index into net_joints
    int pins{};
    int pin_face{};  // male housing
    int pad_face{};  // female housing
    vec2 male_centre{vec2::Zero()};  // of what the leaning housing and its tails cover, not of the pin row
    vec2 male_holes{vec2::Zero()};   // middle of the tails' holes
    vec2 male_dir{vec2::UnitX()};  // unit, along the pin row
    vec2 female_centre{vec2::Zero()};
    vec2 female_dir{vec2::UnitX()};
    double length{};         // male housing
    double male_width{};     // across the pin row, of what the leaning male housing and its tails cover
    double male_housing{};   // of that width, the housing alone, from the side next to the joint
    double female_length{};
    double standoff{};
    std::vector<int> pairs;  // into pogo_set::pairs, in pin order
};

struct pogo_set {
    std::vector<pogo_connector> connectors;
    std::vector<pogo_pair> pairs;
};

double pogo_housing_length(int pins, const params& p);
double pogo_female_length(int pins, const params& p);

// Up to params::pogoCandidatesPerJoint housings of params::pogoPins pins per joint, one at least wherever max_pins has
// them. Those of different joints may clash (pogo_clash), those of one joint never. Every pin lies inside a
// closing interval, spaced by housing length plus params::pogoConnectorGap, both housings whole on their tiles and
// the tails' holes as far from the tile's edge and each other as params ask of cable holes.
// A joint closes in the last fold of net::fold_order on the tree path between its faces; one between two sheets
// is closed by hand, straight along the pins. Pins run along the pad tile's normal.
pogo_set pogo_candidates(const net& net, const params& p);

// Pins of the largest connector, 5 down to 2, that fits the joint with no other housing about; 0 if none does.
// Flat and inward joints take none.
int max_pins(const net& net, const joint& j, const params& p);

// Intervals of t in [0, 1] along joint side_a where a pin closes within params::pogoMaxAxisAngle of its axis.
std::vector<std::pair<double, double>> closing_intervals(const net& net, const joint& j, const params& p);

// Whether q, on the given face, lies within margin of either housing of c.
bool pogo_covers(const pogo_connector& c, int face, const vec2& q, double margin, const params& p);

// Whether a cable's hole at h leaves too little of the tile beside a tail's hole.
inline bool crowds_tail(const vec2& h, const vec2& tail, const params& p)
{
    return (h - tail).norm() < (p.hole_diameter() + tail_hole) / 2 + p.holeWeb - 1e-6;
}

// Whether any housing of a overlaps a housing of b on the same face.
bool pogo_overlap(const pogo_connector& a, const pogo_connector& b, const params& p);

// Whether a and b are too close to both be built: housings nearer than params::pogoConnectorGap, or tails.
bool pogo_clash(const pogo_connector& a, const pogo_connector& b, const params& p);

// Unit normal of the face's top side in the folded pose.
vec3 folded_normal(const face& f);

}  // namespace chitos

#endif  // CHITOS_POGO_HPP
