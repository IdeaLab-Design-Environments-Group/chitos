#ifndef CHITOS_GRAPH_HPP
#define CHITOS_GRAPH_HPP

#include <string>
#include <vector>

#include "geometry/net.hpp"

// Routing graph over holes, pads and pogo ends.
namespace chitos {

enum class node_kind { hole, pad, pogo_end };
enum class layer_side { none, top, bottom };

struct node {
    node_kind kind{node_kind::hole};
    int face{};
    layer_side side{layer_side::none};
    vec2 pos{vec2::Zero()};     // flat coordinates on its face
    vec3 folded{vec3::Zero()};  // the same point in the folded pose
    int resource{};             // nodes of one resource are one piece of metal: a hole's cable, a part's pin
    int source_id{-1};          // index into the exported holes or pogoPairs, else -1
    bool drilled{};             // a pad's landing that its cable reaches through a hole of its own
    int cable_limit{-1};        // cables a pad can take, -1 for no limit
    std::string label;          // what a person calls it, such as "D1 pad 2"
};

enum class edge_kind { run, through, pogo, pad };

struct edge {
    int a{};
    int b{};
    edge_kind kind{edge_kind::run};
    layer_side side{layer_side::none};  // runs and pad links only
    double length{};                     // cable length, 0 for throughs and pogo edges
    int group{-1};                       // pogo edges: the connector housing they belong to
};

struct routing_graph {
    std::vector<node> nodes;
    std::vector<edge> edges;
    int resource_count{};
};

struct terminal_set {
    std::string net;
    std::vector<int> nodes;
};

struct net_route {
    std::string net;
    std::vector<int> edges;  // indices into routing_graph::edges, a tree spanning the net's terminals
};

// Per node, the edge that locks a cable there, or -1: a hole's through edge, a pogo end's pogo
// edge. A cable reaching such a node along any other edge must take that edge.
std::vector<int> through_edges(const routing_graph& g);

}  // namespace chitos

#endif  // CHITOS_GRAPH_HPP
