cmake_minimum_required(VERSION 3.20)
project(chitos LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)
set(CMAKE_EXPORT_COMPILE_COMMANDS ON)

if(NOT CMAKE_BUILD_TYPE)
  set(CMAKE_BUILD_TYPE Release CACHE STRING "Build type" FORCE)
endif()

include(FetchContent)

# Header-only deps: SOURCE_SUBDIR points at a missing folder so their own CMake never runs.
FetchContent_Declare(
  eigen
  URL https://gitlab.com/libeigen/eigen/-/archive/3.4.0/eigen-3.4.0.tar.gz
  DOWNLOAD_EXTRACT_TIMESTAMP TRUE
  SOURCE_SUBDIR no-cmake
)
FetchContent_Declare(
  json
  URL https://github.com/nlohmann/json/releases/download/v3.12.0/json.tar.xz
  DOWNLOAD_EXTRACT_TIMESTAMP TRUE
)
FetchContent_Declare(
  cdt
  GIT_REPOSITORY https://github.com/artem-ogre/CDT.git
  GIT_TAG 2.1.0
  GIT_SHALLOW TRUE
  SOURCE_SUBDIR no-cmake
)
set(CLIPPER2_UTILS OFF CACHE BOOL "" FORCE)
set(CLIPPER2_EXAMPLES OFF CACHE BOOL "" FORCE)
set(CLIPPER2_TESTS OFF CACHE BOOL "" FORCE)
FetchContent_Declare(
  clipper2
  GIT_REPOSITORY https://github.com/AngusJohnson/Clipper2.git
  GIT_TAG Clipper2_2.0.1
  GIT_SHALLOW TRUE
  SOURCE_SUBDIR CPP
)
set(BUILD_SHARED_LIBS OFF CACHE BOOL "" FORCE)
set(BUILD_TESTING OFF CACHE BOOL "" FORCE)
set(FAST_BUILD ON CACHE BOOL "" FORCE)
set(BUILD_EXAMPLES OFF CACHE BOOL "" FORCE)
FetchContent_Declare(
  highs
  GIT_REPOSITORY https://github.com/ERGO-Code/HiGHS.git
  GIT_TAG v1.16.1
  GIT_SHALLOW TRUE
)
FetchContent_MakeAvailable(eigen json cdt clipper2 highs)

add_library(geometry_deps INTERFACE)
target_include_directories(geometry_deps SYSTEM INTERFACE ${eigen_SOURCE_DIR})

add_library(chitos
  src/base/params.cpp
  src/geometry/freespace.cpp
  src/geometry/funnel.cpp
  src/geometry/homotopy.cpp
  src/geometry/net.cpp
  src/geometry/overlap.cpp
  src/mesh/mesh_clean.cpp
  src/mesh/mesh_merge.cpp
  src/mesh/mesh_pattern.cpp
  src/mesh/mesh_simplify.cpp
  src/mesh/mesh_tiles.cpp
  src/parts/footprint.cpp
  src/parts/part_table.cpp
  src/parts/pogo.cpp
  src/design/design.cpp
  src/routing/board.cpp
  src/routing/cables.cpp
  src/routing/graph.cpp
  src/routing/greedy.cpp
  src/routing/joint_plan.cpp
  src/routing/milp.cpp
  src/routing/placement.cpp
  src/routing/reach.cpp
  src/routing/select.cpp
  src/routing/solve.cpp
  src/routing/tile_router.cpp
  src/routing/tile_tree.cpp
  src/routing/verify.cpp
  src/threading/threading.cpp
  src/engine/export.cpp
)
target_include_directories(chitos PUBLIC src)
target_link_libraries(chitos PUBLIC geometry_deps nlohmann_json::nlohmann_json)
target_include_directories(chitos SYSTEM PRIVATE ${cdt_SOURCE_DIR}/CDT/include)
target_link_libraries(chitos PRIVATE Clipper2 highs::highs)
# HiGHS headers warn under -Wextra; treat them as system headers
get_target_property(highs_includes highs::highs INTERFACE_INCLUDE_DIRECTORIES)
target_include_directories(chitos SYSTEM PRIVATE ${highs_includes})

add_library(kicad STATIC src/parts/kicad/kicad.cpp)
target_include_directories(kicad PUBLIC src)
target_link_libraries(chitos PRIVATE kicad)
target_compile_options(chitos PRIVATE -Wall -Wextra -Wpedantic)

set(CHITOS_FOOTPRINT_DIR "${CMAKE_CURRENT_SOURCE_DIR}/src/parts/fab")
if(EMSCRIPTEN)
  add_executable(chitos_wasm src/engine/wasm_main.cpp)
  set_target_properties(chitos_wasm PROPERTIES OUTPUT_NAME chitos SUFFIX .mjs)
  target_link_libraries(chitos_wasm PRIVATE chitos embind)
  target_link_options(chitos_wasm PRIVATE -sMODULARIZE -sEXPORT_ES6 -sENVIRONMENT=web,worker,node
    -sALLOW_MEMORY_GROWTH -sINITIAL_MEMORY=256MB -sMAXIMUM_MEMORY=4GB -sSTACK_SIZE=8MB)
else()
  add_executable(chitos_cli src/engine/main.cpp)
  set_target_properties(chitos_cli PROPERTIES OUTPUT_NAME chitos)
  target_link_libraries(chitos_cli PRIVATE chitos)
  target_compile_definitions(chitos_cli PRIVATE CHITOS_FOOTPRINT_DIR="${CHITOS_FOOTPRINT_DIR}")
endif()

option(CHITOS_BUILD_TESTS "Build the tests" ON)
if(CHITOS_BUILD_TESTS)
  FetchContent_Declare(
    googletest
    URL https://github.com/google/googletest/archive/refs/tags/v1.17.0.zip
    DOWNLOAD_EXTRACT_TIMESTAMP TRUE
  )
  FetchContent_MakeAvailable(googletest)

  add_executable(chitos_tests
    tests/base/params_test.cpp
    tests/geometry/freespace_test.cpp
    tests/geometry/funnel_test.cpp
    tests/geometry/homotopy_test.cpp
    tests/geometry/net_test.cpp
    tests/geometry/overlap_test.cpp
    tests/mesh/mesh_pattern_test.cpp
    tests/mesh/mesh_tiles_test.cpp
    tests/parts/footprint_test.cpp
    tests/parts/part_table_test.cpp
    tests/parts/pogo_test.cpp
    tests/design/design_test.cpp
    tests/routing/board_test.cpp
    tests/routing/cables_test.cpp
    tests/routing/graph_test.cpp
    tests/routing/greedy_test.cpp
    tests/routing/joint_plan_test.cpp
    tests/routing/milp_test.cpp
    tests/routing/placement_test.cpp
    tests/routing/reach_test.cpp
    tests/routing/tile_router_test.cpp
    tests/routing/tile_tree_test.cpp
    tests/routing/verify_test.cpp
    tests/threading/threading_test.cpp
    tests/fixtures/mesh_fixtures.cpp
    tests/fixtures/designs.cpp
  )
  target_link_libraries(chitos_tests PRIVATE chitos GTest::gtest_main)

  # full solves, about half a minute; skip with ctest -LE slow
  add_executable(chitos_slow_tests tests/routing/solve_test.cpp tests/engine/export_test.cpp tests/fixtures/designs.cpp)
  target_link_libraries(chitos_slow_tests PRIVATE chitos GTest::gtest_main)
  foreach(suite chitos_tests chitos_slow_tests)
    target_include_directories(${suite} PRIVATE tests)
    target_compile_definitions(${suite} PRIVATE CHITOS_TEST_DATA_DIR="${CMAKE_CURRENT_SOURCE_DIR}/tests/fixtures/designs"
      CHITOS_FOOTPRINT_DIR="${CHITOS_FOOTPRINT_DIR}")
  endforeach()

  enable_testing()
  add_test(NAME chitos_tests COMMAND chitos_tests)
  add_test(NAME chitos_slow_tests COMMAND chitos_slow_tests)
  set_tests_properties(chitos_slow_tests PROPERTIES LABELS slow)
endif()
