/** public/examples/<slug>.fkld with pictures/<model>.svg and <model>-flat.svg, made from models/<model>.stl there by `npm run examples` */
export interface Example {
  slug: string;
  title: string;
  /** The model's name, if it is not the slug */
  model?: string;
  about?: string;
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

/** Their circuits are in scripts/examples/circuits.ts */
export const BOARD_EXAMPLES: readonly Example[] = [
  { slug: "mood-light", title: "Mood light", model: "tetrahedron", about: "XIAO board and three WS2812B pixels" },
  { slug: "pixel-cube", title: "Pixel cube", model: "cube", about: "XIAO board, button and five WS2812B pixels, one a side" },
  { slug: "pixel-octahedron", title: "Pixel octahedron", model: "octahedron", about: "XIAO board and a chain of seven WS2812B pixels" },
  { slug: "traffic-light", title: "Traffic light", model: "church-tower", about: "XIAO board, button, and three LEDs on pins of their own" },
  { slug: "night-light", title: "Night light", model: "house", about: "XIAO board, light sensor and two LEDs" },
  { slug: "dimmer", title: "Dimmer", model: "square-pyramid", about: "XIAO board, knob and two LEDs" },
  { slug: "weather-cube", title: "Weather cube", model: "cube", about: "Raspberry Pi Pico W, temperature sensor and two LEDs" },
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

export const modelOf = ({ slug, model = slug }: Example): string => model;
