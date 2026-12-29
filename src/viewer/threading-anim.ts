import * as THREE from "three";
import { cableLevels, locate, pathLength, slicePath, stepMarks, wireShape, type WireShape } from "../threading/cable-geometry.js";
import type { ThreadCable, Vec3 } from "../schema/route-result.js";
import { cablePieces, type Merged, mergePieces, type Piece, wireGeometry } from "./net-cable-mesh.js";
import type { NetModel } from "./net-model.js";

const NEEDLE_COLOR = "#1f6feb";
const NEEDLE_SIZE = 2;

/** What is being threaded: a cable and the step it is on its way to */
export interface ThreadPosition {
  cable: number;
  step: number;
}

interface Wire {
  shape: WireShape;
  length: number;
  marks: number[];
  face: number;
}

/** Shown from cable `from` on, the end of a cable half a cable later */
type TimedPiece = Piece & { from: number };

/** Grows one net's cables on the folded model, in threading order */
export class ThreadAnimator {
  /** All cables end to end, mm */
  readonly total: number;
  private readonly wires: Wire[];
  /** The pieces of each mesh come in threading order, so that those to be shown are the first ones */
  private readonly merged: Merged<TimedPiece>[] = [];
  private readonly head: THREE.Mesh<THREE.BufferGeometry, THREE.Material>;
  private readonly needle: THREE.Mesh<THREE.BufferGeometry, THREE.Material>;

  constructor(private readonly model: NetModel, color: string, cables: readonly ThreadCable[], private readonly wireRadius: number) {
    const { paints } = model.materials;
    const tiles = new Map<number, { laid: Vec3[][]; pieces: TimedPiece[] }>();
    this.wires = cables.map((cable, i) => {
      const face = cable.steps[0]!.at.face;
      const tile = tiles.get(face) ?? { laid: [], pieces: [] };
      tiles.set(face, tile);
      const shape = wireShape(cable, tile.laid, wireRadius);
      tile.laid.push(shape.path);
      const { start, rest } = cablePieces(shape, wireRadius, color);
      tile.pieces.push(...start.map((p) => ({ ...p, from: i })), ...rest.map((p) => ({ ...p, from: i + 0.5 })));
      return { shape, face, length: pathLength(shape.path), marks: stepMarks(cable, cableLevels(wireRadius), shape.path) };
    });
    for (const [face, { pieces }] of tiles) {
      const merged = mergePieces(pieces, paints);
      for (const { mesh } of merged) mesh.name = "threaded";
      model.tile(face).add(...merged.map((m) => m.mesh));
      this.merged.push(...merged);
    }
    this.total = this.wires.reduce((sum, w) => sum + w.length, 0);
    this.head = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial({ color, roughness: paints.wire.roughness }));
    this.needle = new THREE.Mesh(new THREE.SphereGeometry(wireRadius * NEEDLE_SIZE, 20, 14), new THREE.MeshStandardMaterial({ color: NEEDLE_COLOR, roughness: 0.4 }));
  }

  /** Running length at which a cable starts, or at which it has reached one of its steps */
  startOf(cable: number, step = 0): number {
    return this.wires.slice(0, cable).reduce((sum, w) => sum + w.length, 0) + (this.wires[cable]?.marks[step] ?? 0);
  }

  /** Draw everything threaded up to `run` mm */
  show(run: number): ThreadPosition | null {
    const at = locate(this.wires.map((w) => w.length), run);
    if (!at) return null;
    const { shape, length, marks, face } = this.wires[at.cable]!;
    const finished = at.along >= length - 1e-6;
    for (const { mesh, pieces, ends } of this.merged) {
      const hidden = pieces.findIndex(({ from }) => from > at.cable + (finished ? 0.5 : 0));
      mesh.geometry.setDrawRange(0, hidden < 0 ? Infinity : (ends[hidden - 1] ?? 0));
    }
    const strip = (length - pathLength(shape.jacket)) / 2;
    const grown = finished ? [] : slicePath(shape.path, strip, at.along);
    this.head.geometry.dispose();
    this.head.geometry = wireGeometry(grown, this.wireRadius) ?? new THREE.BufferGeometry();
    this.head.visible = grown.length > 1;
    this.needle.position.set(...slicePath(shape.path, 0, at.along).at(-1)!);
    this.needle.visible = !finished;
    this.model.tile(face).add(this.head, this.needle);
    const next = marks.findIndex((mark) => mark >= at.along - 1e-6);
    return { cable: at.cable, step: finished || next < 0 ? marks.length - 1 : next };
  }

  dispose(): void {
    for (const mesh of [...this.merged.map((m) => m.mesh), this.head, this.needle]) {
      mesh.removeFromParent();
      mesh.geometry.dispose();
    }
    for (const { material } of [this.head, this.needle]) material.dispose();
  }
}
