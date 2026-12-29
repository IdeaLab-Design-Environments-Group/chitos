import type { Vec3 } from "../geometry/vec3.js";

export type { Vec3 };

/** Point on the flat pattern */
export interface Vec2 {
  x: number;
  y: number;
}

export type Triangle = [number, number, number];

/** Triangles that run anticlockwise seen from outside */
export interface TriMesh {
  vertices: Vec3[];
  faces: Triangle[];
}

/** Why a mesh could not be cut and laid flat: it is no clean surface, or no cuts were found */
export class PipelineError extends Error {
  readonly stage: "mesh" | "unfold";

  constructor(stage: PipelineError["stage"], message: string) {
    super(`${stage}: ${message}`);
    this.name = "PipelineError";
    this.stage = stage;
  }
}
