#include "mesh/mesh.hpp"

#include <algorithm>
#include <numeric>
#include <stdexcept>
#include <string>
#include <utility>

#include <Eigen/Geometry>

#include "mesh/mesh_steps.hpp"

namespace chitos {

namespace {

// Keeps the pieces that fit within max_tiles as they are, largest first, and those big enough to earn a share
// of the tiles once simplified.
tri_mesh without_small_pieces(const tri_mesh& m, int max_tiles, std::vector<std::string>& notes)
{
    constexpr int fewest_closed = 4;
    const tri_neighbours across = neighbours_of(m);
    std::vector<std::vector<int>> pieces = pieces_of(m);
    if (pieces.size() == 1) return m;
    double total = 0;
    for (const std::vector<int>& p : pieces) total += area_of(m, p);
    std::stable_sort(pieces.begin(), pieces.end(),
                     [&](const auto& a, const auto& b) { return area_of(m, a) > area_of(m, b) * (1 + 1e-9); });
    std::vector<int> kept;
    int room = max_tiles;
    int count = 0;
    for (const std::vector<int>& p : pieces) {
        const bool closed = std::all_of(p.begin(), p.end(), [&](int t) { return std::ranges::min(across[t]) >= 0; });
        const int tiles = merge_coplanar(subset(m, p)).mesh.tiles();
        const bool earns_share = max_tiles * area_of(m, p) / total >= (closed ? fewest_closed : 1);
        if (count > 0 && !earns_share && tiles > room) continue;
        kept.insert(kept.end(), p.begin(), p.end());
        room -= tiles;
        ++count;
    }
    if (count < static_cast<int>(pieces.size()))
        notes.push_back("kept " + std::to_string(count) + " of " + std::to_string(pieces.size()) + " separate pieces, largest first");
    std::sort(kept.begin(), kept.end());
    return subset(m, kept);
}

double longest_side(const tile_mesh& m)
{
    double longest = 0;
    for (const std::vector<int>& ring : m.corners)
        for (std::size_t k = 0; k < ring.size(); ++k)
            longest = std::max(longest, (m.points[ring[(k + 1) % ring.size()]] - m.points[ring[k]]).norm());
    return longest;
}

}  // namespace

pattern_tile in_plane(std::vector<vec3> corners)
{
    std::vector<int> order(corners.size());
    std::iota(order.begin(), order.end(), 0);
    const vec3 z = area_normal(corners, order).normalized();
    const vec3 edge = corners[1] - corners[0];
    const vec3 x = (edge - z * z.dot(edge)).normalized();
    const vec3 y = z.cross(x);
    pattern_tile out;
    for (const vec3& p : corners) out.flat.emplace_back(x.dot(p - corners[0]), y.dot(p - corners[0]));
    out.folded = std::move(corners);
    return out;
}

tile_surface make_tiles(const mesh& m, const tile_options& o)
{
    if (!(o.longest_edge > 0)) throw std::runtime_error{"longest edge must be positive"};
    if (o.max_tiles < 1) throw std::runtime_error{"at least one tile is needed"};
    tile_surface out;
    const tri_mesh surface = clean_surface(m, out.notes);
    merged_tiles tiles = merge_coplanar(surface);
    if (tiles.mesh.tiles() > o.max_tiles) {
        const tri_mesh kept = without_small_pieces(surface, o.max_tiles, out.notes);
        tiles = merge_coplanar(kept);
        if (const int before = tiles.mesh.tiles(); before > o.max_tiles) {
            tiles = merge_coplanar(simplify(kept, o.max_tiles));
            const int after = tiles.mesh.tiles();
            if (after < before) out.notes.push_back("simplified " + std::to_string(before) + " flat faces to " + std::to_string(after) + " tiles");
            if (after > o.max_tiles) out.notes.push_back("could not get down to " + std::to_string(o.max_tiles) + " tiles");
        }
    }
    if (tiles.mesh.corners.empty()) throw std::runtime_error{"mesh: no usable surface"};
    if (tiles.cut_tiles > 0)
        out.notes.push_back("cut " + std::to_string(tiles.cut_tiles) + " faces with a hole into simple tiles");

    flatten(tiles.mesh);
    const double scale = o.longest_edge / longest_side(tiles.mesh);
    for (vec3& p : tiles.mesh.points) p *= scale;
    for (const std::vector<int>& ring : tiles.mesh.corners) {
        std::vector<vec3> corners;
        for (const int v : ring) corners.push_back(tiles.mesh.points[v]);
        out.tiles.push_back(in_plane(std::move(corners)));
    }
    return out;
}

}  // namespace chitos
