#!/bin/sh
# Builds public/core/chitos.{mjs,wasm}. Arguments go to cmake, e.g. -DFETCHCONTENT_SOURCE_DIR_HIGHS=dir
set -e
cd "$(dirname "$0")/.."
command -v emcmake >/dev/null || { echo "Emscripten is not installed: brew install emscripten" >&2; exit 1; }
# emcc's own config may name a node that does not run
EM_NODE_JS="${EM_NODE_JS:-$(command -v node)}"
export EM_NODE_JS
flags="-fwasm-exceptions -msimd128"
# HiGHS asks for a processor name and pthreads, neither of which a single-threaded build has
emcmake cmake -S core -B core/build-wasm -G Ninja -DCMAKE_BUILD_TYPE=Release -DCHITOS_BUILD_TESTS=OFF \
  -DEMSCRIPTEN_SYSTEM_PROCESSOR=wasm32 -DCMAKE_HAVE_LIBC_PTHREAD=1 \
  "-DCMAKE_C_FLAGS=$flags" "-DCMAKE_CXX_FLAGS=$flags" "$@"
cmake --build core/build-wasm --target chitos_wasm
mkdir -p public/core
cp core/build-wasm/chitos.mjs core/build-wasm/chitos.wasm public/core/
