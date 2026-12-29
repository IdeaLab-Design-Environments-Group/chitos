#ifndef CHITOS_TESTS_MESH_FIXTURES_HPP
#define CHITOS_TESTS_MESH_FIXTURES_HPP

#include <vector>

#include "mesh/mesh.hpp"
#include "geometry/net.hpp"

namespace chitos {

// Regular tetrahedron cut along three edges into one large triangle: a centre face and three flaps that
// fold down, so the top side of every tile ends up outside.
net make_tet_net(double edge);

}  // namespace chitos

namespace chitos::fixtures {

mesh box(const vec3& lo, const vec3& hi);
mesh open_box();         // unit cube without its top
mesh l_prism();          // L-shaped outline, 8 faces
mesh saddle();           // 8 triangles round one vertex, angles adding up to more than a full turn
mesh square_ring();      // 3 x 3 x 1 plate with a 1 x 1 hole through it, given as quads
mesh half_ramp();        // box whose front top edge meets two differently tilted roofs
mesh uv_sphere(int around, int rings);

mesh joined(const mesh& a, const mesh& b);
mesh moved(mesh m, const vec3& by);
mesh inside_out(mesh m);
mesh soup(const mesh& m);  // every face fanned into triangles with vertices of their own, as in an STL
mesh refined(mesh m, int times);  // triangles only: each split into four

struct tile_checks {
    double seam_gap{1e-7};  // mm two joined sides may lie apart when folded
};

// Everything that must hold for any net of tiles.
void expect_valid_net(const net& n, const tile_checks& c = {});

int count_sides(const net& n, side_kind kind);
int count_joints(const net& n, bool hinges);  // hinges, or else seams
int count_sheets(const net& n);
int count_pieces(const net& n);  // of the folded surface
double longest_side(const net& n);
double folded_volume(const net& n);
double folded_area(const net& n);

// Whether two simple polygons share area; touching is allowed.
bool polygons_overlap(const std::vector<vec2>& a, const std::vector<vec2>& b);

// Each tile on a sheet of its own, so that every joint is a seam.
net loose_net(std::vector<pattern_tile> tiles);
net loose_net(const mesh& m);

// The cross: one square with four round it and the last on the far side of the second. A single sheet.
net cube_net(double edge);

}  // namespace chitos::fixtures

#endif  // CHITOS_TESTS_MESH_FIXTURES_HPP
