/** A mesh in public/examples. Its pictures are pictures/<slug>.svg and <slug>-flat.svg, drawn by scripts/gen-mesh-pictures.ts. */
export interface ExampleMesh {
  slug: string;
  title: string;
  file: string;
  /** mm, where the usual size leaves no room to wire it */
  longestEdge?: number;
}

export const EXAMPLE_MESHES: readonly ExampleMesh[] = [
  { slug: "tetrahedron", title: "Tetrahedron", file: "sample-tetrahedron.stl" },
  { slug: "cube", title: "Cube", file: "sample-cube.stl" },
  { slug: "octahedron", title: "Octahedron", file: "sample-octahedron.stl" },
  { slug: "square-pyramid", title: "Square pyramid", file: "pyramid.stl" },
  { slug: "hexagonal-pyramid", title: "Hexagonal pyramid", file: "sample-hex-pyramid.stl", longestEdge: 90 },
  { slug: "house", title: "House", file: "house.stl" },
  { slug: "church", title: "Church", file: "church.stl" },
  { slug: "church-tower", title: "Church tower", file: "church-tower.stl" },
];

/** What a first visit opens */
export const FIRST_EXAMPLE = EXAMPLE_MESHES[0]!;
