#ifndef CHITOS_JOINT_PLAN_HPP
#define CHITOS_JOINT_PLAN_HPP

#include <map>
#include <random>
#include <vector>

#include "routing/select.hpp"

namespace chitos {

// Sets of joints that link all tiles as a tree and that every net can follow, in random order, by how often nets cross
// a joint of the set. A tile passes a net on over at most two joints, and over one more for each cable its pads take
// beyond two. The connectors at the joints of a set can stand together. Lost pins do not count.
std::map<int, std::vector<std::vector<int>>> joint_plans(const board& b, const std::vector<std::vector<int>>& rivals, const std::vector<net_pin>& lost,
                                                         std::mt19937& random);

}  // namespace chitos

#endif  // CHITOS_JOINT_PLAN_HPP
