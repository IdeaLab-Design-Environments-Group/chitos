#include <gtest/gtest.h>

#include <algorithm>
#include <iterator>
#include <vector>

#include "routing/cables.hpp"
#include "engine/export.hpp"
#include "geometry/freespace.hpp"
#include "geometry/overlap.hpp"
#include "fixtures/designs.hpp"
#include "fixtures/mesh_fixtures.hpp"

namespace {

using chitos::layer_side;

const chitos::board& default_board()
{
    static const chitos::board b = chitos::testing::design_board("tetra");
    return b;
}

// The pads of one net on one face, as cable ends.
std::vector<chitos::solder_point> net_points(const chitos::board& b, int net, int face)
{
    std::vector<chitos::solder_point> out;
    for (const int v : b.terminals[net].nodes)
        if (b.graph.nodes[v].face == face) out.push_back({v, b.graph.nodes[v].pos, b.graph.nodes[v].side});
    return out;
}

// Tiles that close onto each other's outer side lose their thickness there.
TEST(PrintedTile, IsSmallerAndMoreSoAtAnInwardFold)
{
    chitos::mesh m = chitos::fixtures::l_prism();
    for (auto& v : m.vertices) v *= 60;
    const auto net = chitos::fixtures::loose_net(m);
    int inward = 0;
    for (const auto& j : chitos::net_joints(net)) {
        const auto& f = net.faces[j.face_a];
        const auto plate = chitos::printed_tile(net, j.face_a);
        ASSERT_EQ(plate.size(), f.flat.size());
        const chitos::vec2 middle = f.side_point(j.side_a, 0.5);
        const chitos::vec2 side = f.side_point(j.side_a, 1) - f.side_point(j.side_a, 0);
        const chitos::vec2 in = chitos::vec2(-side.y(), side.x()).normalized();
        const bool folds_in = chitos::dihedral_angle(net, j) > M_PI + 1e-6;
        const double gap = folds_in ? 1.5 : 0.8;
        inward += folds_in ? 1 : 0;
        EXPECT_FALSE(chitos::well_inside(plate, middle + (gap - 0.01) * in, 0));
        EXPECT_TRUE(chitos::well_inside(plate, middle + (gap + 0.01) * in, 0));
    }
    EXPECT_EQ(inward, 1);
}

// The app draws side k of a plate from corners k and k + 1, as of the tile.
TEST(PrintedTile, IsGivenToTheAppCornerByCorner)
{
    chitos::mesh m = chitos::fixtures::l_prism();
    for (auto& v : m.vertices) v *= 60;
    const auto net = chitos::fixtures::loose_net(m);
    const auto tiles = chitos::net_json(net);
    ASSERT_EQ(tiles["faces"].size(), net.faces.size());
    for (const auto& f : net.faces) {
        const auto& given = tiles["faces"][f.id];
        ASSERT_EQ(given["plate"].size(), f.flat.size());
        for (std::size_t k = 0; k < f.flat.size(); ++k) {
            const chitos::vec2 a = f.flat[k];
            const chitos::vec2 side = (f.flat[(k + 1) % f.flat.size()] - a).normalized();
            for (const std::size_t corner : {k, (k + 1) % f.flat.size()}) {
                const chitos::vec2 p{given["plate"][corner][0].get<double>(), given["plate"][corner][1].get<double>()};
                EXPECT_NEAR(chitos::cross2(side, p - a), given["sides"][k]["gap"].get<double>(), 1e-6) << f.id << " side " << k;
            }
        }
    }
    int seams = 0;
    int hinges = 0;
    for (const auto& j : tiles["joints"])
        EXPECT_EQ(j["name"], j["hinge"].get<bool>() ? "hinge " + std::to_string(++hinges) : "seam " + std::to_string(++seams));
}

TEST(CableFreeSpace, PartBodiesBlockTheTopOnly)
{
    const auto& b = default_board();
    for (const chitos::part& pt : b.parts) {
        const chitos::face_sides fs = chitos::face_free_space(b, pt.face);
        EXPECT_FALSE(chitos::contains(fs.top, pt.pos)) << pt.id;
        EXPECT_TRUE(chitos::contains(fs.bottom, pt.pos)) << pt.id;
    }
}

TEST(CableFreeSpace, HousingClearUndersideAvoidsEveryHousing)
{
    const auto& b = default_board();
    for (std::size_t i = 0; i < b.connectors.size(); ++i) {
        if (b.connector_blocker[i] >= 0) continue;
        const chitos::pogo_connector& c = b.connectors[i];
        const chitos::face_sides fs = chitos::face_free_space(b, c.pad_face);
        const chitos::face_sides clear = chitos::clear_of_housings(b, fs);
        EXPECT_TRUE(chitos::contains(fs.bottom, c.female_centre)) << i;
        EXPECT_FALSE(chitos::contains(clear.bottom, c.female_centre)) << i;
    }
}

// The male housing leans, so its back lies further from the joint than its mating face.
TEST(CableFreeSpace, HousingClearUndersideAvoidsTheBackOfEachMaleHousing)
{
    const auto& b = default_board();
    for (std::size_t i = 0; i < b.connectors.size(); ++i) {
        if (b.connector_blocker[i] >= 0) continue;
        const chitos::pogo_connector& c = b.connectors[i];
        const chitos::face& f = b.net.faces[c.pin_face];
        const chitos::face_sides clear = chitos::clear_of_housings(b, chitos::face_free_space(b, c.pin_face));
        for (const int k : c.pairs) {
            const chitos::pogo_pair& q = b.pogos[k];
            const chitos::vec3 axis = (q.base - q.meet).normalized();
            const chitos::vec2 row = c.female_dir * (b.params.pogoHousingWidth / 2);
            const chitos::vec3 across = b.net.faces[c.pad_face].rotation * chitos::vec3(-row.y(), row.x(), 0);
            for (const double v : {-1.0, 0.0, 1.0}) {
                const chitos::vec3 back = q.base + b.params.pogoMaleHeight * axis + v * across;
                EXPECT_FALSE(chitos::contains(clear.bottom, (f.rotation.transpose() * (back - f.offset)).head<2>())) << i;
            }
        }
    }
}

TEST(CableFreeSpace, HousingClearUndersideGrowsWithTheHousingsLean)
{
    auto b = default_board();
    chitos::pogo_connector& c = b.connectors[0];
    ASSERT_LT(b.connector_blocker[0], 0);
    const chitos::face_sides fs = chitos::face_free_space(b, c.pin_face);
    const chitos::vec2 across(-c.male_dir.y(), c.male_dir.x());
    const double centre = across.dot(b.net.faces[c.pin_face].centroid() - c.male_centre);
    const chitos::vec2 beside = c.male_centre + std::copysign(c.male_width / 2 + 2, centre) * across;
    EXPECT_TRUE(chitos::contains(chitos::clear_of_housings(b, fs).bottom, beside));
    c.male_width += 6;
    EXPECT_FALSE(chitos::contains(chitos::clear_of_housings(b, fs).bottom, beside));
}

TEST(CableCandidates, StayInFreeSpaceAndChangeSideAtEachHole)
{
    const auto& b = default_board();
    const chitos::params& p = b.params;
    for (int face = 0; face < static_cast<int>(b.net.faces.size()); ++face) {
        const chitos::face_sides fs = chitos::face_free_space(b, face);
        const auto points = net_points(b, 0, face);
        ASSERT_GE(points.size(), 2u);
        const auto g = chitos::build_cable_graph(fs, chitos::hole_slots(fs, points, p), points, p);
        const auto cands = chitos::cable_candidates(g, face, 0, 1, p);
        ASSERT_FALSE(cands.empty()) << "face " << face;
        for (const auto& c : cands) {
            ASSERT_EQ(c.segments.size(), c.holes.size() + 1);
            EXPECT_LE(static_cast<int>(c.holes.size()), p.maxCableHoles);
            EXPECT_EQ(c.segments.front().side, points[0].side);
            EXPECT_EQ(c.segments.back().side, points[1].side);
            double length = 0;
            for (std::size_t i = 0; i < c.segments.size(); ++i) {
                const auto& s = c.segments[i];
                const auto& space = s.side == layer_side::top ? fs.top : fs.bottom;
                EXPECT_TRUE(chitos::segment_inside(space, s.a, s.b)) << "face " << face << " segment " << i;
                if (i > 0) {
                    EXPECT_NE(s.side, c.segments[i - 1].side);
                    EXPECT_LT((s.a - c.segments[i - 1].b).norm(), 1e-9);
                }
                length += (s.b - s.a).norm();
            }
            EXPECT_NEAR(length, c.length, 1e-6);
        }
    }
}

TEST(CableCandidates, CheapestComesFirst)
{
    const auto& b = default_board();
    const chitos::params& p = b.params;
    const chitos::face_sides fs = chitos::face_free_space(b, 1);
    const auto points = net_points(b, 1, 1);
    const auto g = chitos::build_cable_graph(fs, chitos::hole_slots(fs, points, p), points, p);
    const auto cands = chitos::cable_candidates(g, 1, 0, 1, p);
    const auto cost = [&](const chitos::cable_candidate& c) {
        return p.wLen * c.length + p.wHole * static_cast<double>(c.holes.size());
    };
    ASSERT_EQ(static_cast<int>(cands.size()), p.cableCandidates);
    for (const auto& c : cands) EXPECT_LE(cost(cands.front()), cost(c) + 1e-9);
}

TEST(CableCandidates, KeepClearOfCablesInTheWay)
{
    const auto& b = default_board();
    const chitos::params& p = b.params;
    const chitos::face_sides fs = chitos::face_free_space(b, 1);
    const auto points = net_points(b, 1, 1);
    auto g = chitos::build_cable_graph(fs, chitos::hole_slots(fs, points, p), points, p);
    const auto first = chitos::cable_candidates(g, 1, 0, 1, p).front();
    ASSERT_TRUE(chitos::cables_clash(first, first, p));
    chitos::keep_off(g, {first}, p);
    EXPECT_FALSE(chitos::cables_clash(chitos::cable_candidates(g, 1, 0, 1, p).front(), first, p));
    chitos::keep_off(g, {}, p);
    EXPECT_EQ(chitos::cable_candidates(g, 1, 0, 1, p).front().holes, first.holes);
}

TEST(CablePaths, TakeNoClosedShape)
{
    const auto& b = default_board();
    const chitos::params& p = b.params;
    const chitos::face_sides fs = chitos::face_free_space(b, 1);
    const auto points = net_points(b, 1, 1);
    const auto g = chitos::build_cable_graph(fs, chitos::hole_slots(fs, points, p), points, p);
    const auto open = chitos::cable_paths(g, 1, 0, 1, 1, p);
    ASSERT_EQ(open.size(), 1u);
    chitos::shape_set closed{g.shapes.size()};
    closed.add(open.front().shapes.front());
    const auto around = chitos::cable_paths(g, 1, 0, 1, 1, p, &closed);
    ASSERT_EQ(around.size(), 1u);
    for (const int shape : around.front().shapes) EXPECT_FALSE(closed.has(shape));
}

// Between an LED and the narrow corner it points to there is room for two holes only nearly in line.
TEST(CableFreeSpace, PadsInTightCornersGetTwoHolesThatFitTogether)
{
    const auto b = chitos::testing::design_board("hexagonal_pyramid");
    const chitos::params& p = b.params;
    for (const auto& f : b.net.faces) {
        const chitos::face_sides fs = chitos::face_free_space(b, f.id);
        std::vector<chitos::solder_point> points = net_points(b, 0, f.id);
        const auto gnd = net_points(b, 1, f.id);
        points.insert(points.end(), gnd.begin(), gnd.end());
        const auto slots = chitos::hole_slots(fs, points, p);
        for (const auto& pad : points) {
            if (pad.side != layer_side::top) continue;
            std::vector<chitos::vec2> seen;
            std::copy_if(slots.begin(), slots.end(), std::back_inserter(seen),
                         [&](const auto& s) { return chitos::segment_inside(fs.top, pad.pos, s); });
            const auto fit = [&](const chitos::vec2& x, const chitos::vec2& y) {
                return (x - y).norm() >= p.wire_pitch() && !chitos::cables_clash(pad.pos, x, pad.pos, y, p.cableDiameter);
            };
            const bool two = std::any_of(seen.begin(), seen.end(), [&](const auto& x) {
                return std::any_of(seen.begin(), seen.end(), [&](const auto& y) { return fit(x, y); });
            });
            EXPECT_TRUE(two) << b.graph.nodes[pad.node].label;
        }
    }
}

// The drill leaves holeWeb of tile between any two holes, those of one cable included.
TEST(CableCandidates, HolesOfOneCableKeepTheirWeb)
{
    const auto& b = default_board();
    const chitos::params& p = b.params;
    for (const auto& f : b.net.faces) {
        const chitos::face_sides fs = chitos::face_free_space(b, f.id);
        std::vector<chitos::solder_point> points = net_points(b, 0, f.id);
        const auto gnd = net_points(b, 1, f.id);
        points.insert(points.end(), gnd.begin(), gnd.end());
        std::vector<chitos::vec2> slots = chitos::hole_slots(fs, points, p);
        const auto approach = chitos::pin_approach_slots(fs, b, p);
        slots.insert(slots.end(), approach.begin(), approach.end());
        const auto g = chitos::build_cable_graph(fs, slots, points, p);
        for (int i = 0; i < static_cast<int>(points.size()); ++i)
            for (int j = i + 1; j < static_cast<int>(points.size()); ++j)
                for (const auto& c : chitos::cable_candidates(g, f.id, i, j, p))
                    for (std::size_t h = 0; h < c.holes.size(); ++h)
                        for (std::size_t k = h + 1; k < c.holes.size(); ++k)
                            EXPECT_GE((c.holes[h] - c.holes[k]).norm(), p.wire_pitch() - 1e-9)
                                << "face " << f.id << " holes " << h << " and " << k;
    }
}

// A leg or pad is soldered, so no hole may be drilled through it.
TEST(CableFreeSpace, HoleSlotsStayOffPads)
{
    const auto& b = default_board();
    const chitos::params& p = b.params;
    for (const auto& f : b.net.faces) {
        const chitos::face_sides fs = chitos::face_free_space(b, f.id);
        std::vector<chitos::solder_point> points = net_points(b, 0, f.id);
        const auto gnd = net_points(b, 1, f.id);
        points.insert(points.end(), gnd.begin(), gnd.end());
        for (const chitos::vec2& q : chitos::hole_slots(fs, points, p))
            EXPECT_TRUE(chitos::clear_of_pads(b, f.id, q, p.hole_diameter() / 2 + p.holeWeb))
                << "face " << f.id << " slot " << q.transpose();
    }
}

TEST(CableFreeSpace, PointOnAPadIsNotClear)
{
    const auto& b = default_board();
    for (const chitos::part& pt : b.parts)
        for (const chitos::part_pad& pad : pt.pads) {
            EXPECT_FALSE(chitos::clear_of_pads(b, pt.face, pad.pos, 0.0)) << pt.id;
            const double reach = pad.size.x() / 2;
            EXPECT_FALSE(chitos::clear_of_pads(b, pt.face, pad.pos + pt.axis * (reach + 0.4), 0.5)) << pt.id;
        }
}

// A wired pad opens the way out from its part; the package beside it, an unwired pad and the cell stay closed.
TEST(CableFreeSpace, OnlyWiredPadsOpenTheirPart)
{
    const auto b = chitos::testing::design_board("three_net");
    const auto& sw = chitos::testing::part_called(b, "S1");
    const auto fs = chitos::face_free_space(b, sw.face);
    for (const char* name : {"1", "2"}) {
        const auto& pad = chitos::testing::pad_called(sw, name);
        EXPECT_TRUE(chitos::segment_inside(fs.top, pad.pos, pad.pos + 8 * pad.out)) << name;
    }
    const auto& unwired = chitos::testing::pad_called(sw, "3");
    EXPECT_FALSE(chitos::contains(fs.top, unwired.pos));
    EXPECT_FALSE(chitos::contains(fs.top, unwired.pos + unwired.out * 1.5));
    EXPECT_TRUE(chitos::contains(fs.bottom, unwired.pos));

    const auto& holder = chitos::testing::part_called(b, "BT1");
    const auto root = chitos::face_free_space(b, holder.face);
    EXPECT_TRUE(chitos::contains(root.top, holder.pads[0].pos));
    EXPECT_FALSE(chitos::contains(root.top, holder.pos));
    EXPECT_TRUE(chitos::contains(root.bottom, holder.pos));
}

// No hole under a part, even where its pads have opened the way for cables.
TEST(CableFreeSpace, HoleSlotsStayOffCourtyards)
{
    for (const char* name : {"tetra", "cube", "three_net"}) {
        const auto b = chitos::testing::design_board(name);
        const chitos::params& p = b.params;
        for (const auto& f : b.net.faces) {
            const chitos::face_sides fs = chitos::face_free_space(b, f.id);
            std::vector<chitos::solder_point> points;
            for (std::size_t n = 0; n < b.terminals.size(); ++n)
                for (const auto& sp : net_points(b, static_cast<int>(n), f.id)) points.push_back(sp);
            for (const chitos::vec2& q : chitos::hole_slots(fs, points, p))
                EXPECT_TRUE(chitos::clear_of(fs.courtyards, q, p.hole_diameter() / 2)) << name << " face " << f.id;
        }
    }
}

}  // namespace
