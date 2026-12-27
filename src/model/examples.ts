/** public/examples/<slug>.fkld with pictures/<slug>.svg and <slug>-flat.svg, made from models/<slug>.stl by `npm run examples` */
export interface Example {
  slug: string;
  title: string;
}

export const CIRCUIT_EXAMPLES: readonly Example[] = [
  { slug: "tetrahedron", title: "Tetrahedron" },
  { slug: "cube", title: "Cube" },
  { slug: "octahedron", title: "Octahedron" },
  { slug: "square-pyramid", title: "Square pyramid" },
  { slug: "hexagonal-pyramid", title: "Hexagonal pyramid" },
  { slug: "house", title: "House" },
  { slug: "church", title: "Church" },
  { slug: "church-tower", title: "Church tower" },
];

export const TRACEFORM_1_EXAMPLES: readonly Example[] = [
  { slug: "bat-body", title: "Bat body" },
  { slug: "bat-ear-left", title: "Bat ear, left" },
  { slug: "bat-ear-right", title: "Bat ear, right" },
  { slug: "bat-wing-left", title: "Bat wing, left" },
  { slug: "bat-wing-right", title: "Bat wing, right" },
  { slug: "clock-base", title: "Clock base" },
  { slug: "clock-case", title: "Clock case" },
  { slug: "desk-lamp-base", title: "Desk lamp base" },
  { slug: "desk-lamp-shade", title: "Desk lamp shade" },
  { slug: "drums-bass", title: "Bass drum" },
  { slug: "drums-tom-high", title: "Tom, high" },
  { slug: "drums-tom-low", title: "Tom, low" },
  { slug: "guitar-headstock", title: "Guitar headstock" },
  { slug: "guitar-neck", title: "Guitar neck" },
  { slug: "guitar-upper-bout", title: "Guitar upper bout" },
  { slug: "guitar-lower-bout", title: "Guitar lower bout" },
  { slug: "teapot-body", title: "Teapot body" },
  { slug: "teapot-spout", title: "Teapot spout" },
  { slug: "teapot-handle-solid", title: "Teapot handle" },
  { slug: "thermometer-bulb", title: "Thermometer bulb" },
  { slug: "thermometer-tube", title: "Thermometer tube" },
];

/** What a first visit opens */
export const FIRST_EXAMPLE = CIRCUIT_EXAMPLES.find((e) => e.slug === "house")!;
