/** A mesh in public/examples. Its pictures are pictures/<slug>.svg and <slug>-flat.svg, drawn by scripts/gen-mesh-pictures.ts. */
export interface ExampleMesh {
  slug: string;
  title: string;
  file: string;
  /** For models whose tiles are too small for a circuit: opened with this many tiles and no parts */
  maxTiles?: number;
}

export const EXAMPLE_MESHES: readonly ExampleMesh[] = [
  { slug: "tetrahedron", title: "Tetrahedron", file: "sample-tetrahedron.stl" },
  { slug: "cube", title: "Cube", file: "sample-cube.stl" },
  { slug: "octahedron", title: "Octahedron", file: "sample-octahedron.stl" },
  { slug: "square-pyramid", title: "Square pyramid", file: "pyramid.stl" },
  { slug: "hexagonal-pyramid", title: "Hexagonal pyramid", file: "sample-hex-pyramid.stl" },
  { slug: "house", title: "House", file: "house.stl" },
  { slug: "church", title: "Church", file: "church.stl" },
  { slug: "church-tower", title: "Church tower", file: "church-tower.stl" },
];

/** More than any of them has flat faces */
const FULL_DETAIL = 120;

export const TRACEFORM_1_MESHES: readonly ExampleMesh[] = [
  { slug: "bat-body", title: "Bat body", file: "bat-body.stl", maxTiles: FULL_DETAIL },
  { slug: "bat-ear-left", title: "Bat ear, left", file: "bat-ear-left.stl", maxTiles: FULL_DETAIL },
  { slug: "bat-ear-right", title: "Bat ear, right", file: "bat-ear-right.stl", maxTiles: FULL_DETAIL },
  { slug: "bat-wing-left", title: "Bat wing, left", file: "bat-wing-left.stl", maxTiles: FULL_DETAIL },
  { slug: "bat-wing-right", title: "Bat wing, right", file: "bat-wing-right.stl", maxTiles: FULL_DETAIL },
  { slug: "clock-base", title: "Clock base", file: "clock-base.stl", maxTiles: FULL_DETAIL },
  { slug: "clock-case", title: "Clock case", file: "clock-case.stl", maxTiles: FULL_DETAIL },
  { slug: "desk-lamp-base", title: "Desk lamp base", file: "desk-lamp-base.stl", maxTiles: FULL_DETAIL },
  { slug: "desk-lamp-shade", title: "Desk lamp shade", file: "desk-lamp-shade.stl", maxTiles: FULL_DETAIL },
  { slug: "drums-bass", title: "Bass drum", file: "drums-bass.stl", maxTiles: FULL_DETAIL },
  { slug: "drums-tom-high", title: "Tom, high", file: "drums-tom-high.stl", maxTiles: FULL_DETAIL },
  { slug: "drums-tom-low", title: "Tom, low", file: "drums-tom-low.stl", maxTiles: FULL_DETAIL },
  { slug: "guitar-headstock", title: "Guitar headstock", file: "guitar-headstock.stl", maxTiles: FULL_DETAIL },
  { slug: "guitar-neck", title: "Guitar neck", file: "guitar-neck.stl", maxTiles: FULL_DETAIL },
  { slug: "guitar-upper-bout", title: "Guitar upper bout", file: "guitar-upper-bout.stl", maxTiles: FULL_DETAIL },
  { slug: "guitar-lower-bout", title: "Guitar lower bout", file: "guitar-lower-bout.stl", maxTiles: FULL_DETAIL },
  { slug: "teapot-body", title: "Teapot body", file: "teapot-body.stl", maxTiles: FULL_DETAIL },
  { slug: "teapot-spout", title: "Teapot spout", file: "teapot-spout.stl", maxTiles: FULL_DETAIL },
  { slug: "teapot-handle-solid", title: "Teapot handle", file: "teapot-handle-solid.stl", maxTiles: FULL_DETAIL },
  { slug: "thermometer-bulb", title: "Thermometer bulb", file: "thermometer-bulb.stl", maxTiles: FULL_DETAIL },
  { slug: "thermometer-tube", title: "Thermometer tube", file: "thermometer-tube.stl", maxTiles: FULL_DETAIL },
];

/** What a first visit opens */
export const FIRST_EXAMPLE = EXAMPLE_MESHES.find((e) => e.slug === "house")!;
