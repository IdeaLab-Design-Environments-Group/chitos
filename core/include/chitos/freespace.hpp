#ifndef CHITOS_FREESPACE_HPP
#define CHITOS_FREESPACE_HPP

#include <array>
#include <utility>
#include <vector>

#include "chitos/net.hpp"

// Where a cable's centre line may lie on one side of a tile, and its triangulation.
namespace chitos {

using polygon = std::vector<vec2>;  // simple ring, either orientation, not closed

struct region {
    std::vector<polygon> outer;  // CCW rings
    std::vector<polygon> holes;  // CW rings, each inside one outer
};

// A keep-out. Its openings, such as the way in to a pad, stay free once it is grown.
struct obstacle {
    polygon body;
    std::vector<polygon> openings;
};

// The tile inset by margin, minus every obstacle grown by margin (mitered corners).
region free_region(const polygon& tile, const std::vector<obstacle>& obstacles, double margin);

double area(const region& r);

// The same ring in the winding contains() expects of an outline.
polygon counter_clockwise(polygon ring);

// The ring moved out by margin, or in if negative; empty if nothing is left.
polygon grown(const polygon& ring, double margin);

// The ring with side k (from corner k to the next) moved in by gaps[k]. A ring too thin for that gives up some gap.
polygon inset(const polygon& ring, const std::vector<double>& gaps);

// Regular polygon around a circle, so that it covers it.
polygon circle_polygon(const vec2& centre, double radius);

// Area two rings share.
double shared_area(const polygon& a, const polygon& b);

// Inside an outer ring and outside every hole; the boundary counts as inside.
bool contains(const region& r, const vec2& p);

// Inside a counter-clockwise ring or on it.
bool contains(const polygon& ring, const vec2& p);

double segment_distance(const vec2& q, const vec2& a, const vec2& b);

// Inside a counter-clockwise ring, at least clearance from its sides.
bool well_inside(const polygon& ring, const vec2& p, double clearance);

// The parts of a-b in r, as distances from a, in order; the boundary counts as inside.
std::vector<std::pair<double, double>> free_stretches(const region& r, const vec2& a, const vec2& b);

// Whether the whole segment lies in r.
bool segment_inside(const region& r, const vec2& a, const vec2& b);

// A reflex corner of the free space: a taut path can bend only here.
struct corner {
    vec2 pos{vec2::Zero()};
    vec2 bisector{vec2::UnitX()};  // unit, pointing into the free space
};

std::vector<corner> free_corners(const region& r);

struct triangulation {
    std::vector<vec2> vertices;
    std::vector<std::array<int, 3>> triangles;   // CCW
    std::vector<std::array<int, 3>> neighbours;  // across edge (i, i+1); -1 on the region boundary
};

triangulation triangulate(const region& r);

// A triangle containing p (boundary included), or -1.
int locate(const triangulation& t, const vec2& p);

}  // namespace chitos

#endif  // CHITOS_FREESPACE_HPP
