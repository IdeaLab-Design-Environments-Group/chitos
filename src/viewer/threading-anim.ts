import * as THREE from "three";
import { cableLevels, locate, pathLength, slicePath, stepMarks, wireShape, type WireShape } from "../threading/cable-geometry.js";
import type { ThreadCable, Vec3 } from "../schema/route-result.js";
import { cableMesh, wireGeometry } from "./net-cable-mesh.js";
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
  mesh: THREE.Group;
  tile: THREE.Group;
}

/** Grows one net's cables on the folded model, in threading order */
export class ThreadAnimator {
  /** All cables end to end, mm */
  readonly total: number;
  private readonly wires: Wire[];
  private readonly head: THREE.Mesh;
  private readonly needle: THREE.Mesh;

  constructor(model: NetModel, net: string, cables: readonly ThreadCable[], private readonly wireRadius: number) {
    const laid = new Map<number, Vec3[][]>();
    const material = model.netMaterial(net);
    this.wires = cables.map((cable) => {
      const face = cable.steps[0]!.at.face;
      const below = laid.get(face) ?? [];
      const shape = wireShape(cable, below, wireRadius);
      laid.set(face, [...below, shape.path]);
      const mesh = cableMesh(shape, wireRadius, material, model.cableMaterials);
      const tile = model.tile(face);
      tile.add(mesh);
      return { shape, mesh, tile, length: pathLength(shape.path), marks: stepMarks(cable, cableLevels(wireRadius), shape.path) };
    });
    this.total = this.wires.reduce((sum, w) => sum + w.length, 0);
    this.head = new THREE.Mesh(new THREE.BufferGeometry(), material);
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
    const { shape, length, marks, tile } = this.wires[at.cable]!;
    const finished = at.along >= length - 1e-6;
    this.wires.forEach(({ mesh }, i) => {
      mesh.visible = i <= at.cable;
      for (const part of mesh.children) part.visible = i < at.cable || finished || part.name === "start";
    });
    const strip = (length - pathLength(shape.jacket)) / 2;
    const grown = finished ? [] : slicePath(shape.path, strip, at.along);
    this.head.geometry.dispose();
    this.head.geometry = wireGeometry(grown, this.wireRadius) ?? new THREE.BufferGeometry();
    this.head.visible = grown.length > 1;
    const tip = slicePath(shape.path, 0, at.along).at(-1)!;
    this.needle.position.set(...tip);
    this.needle.visible = !finished;
    tile.add(this.head, this.needle);
    const next = marks.findIndex((mark) => mark >= at.along - 1e-6);
    return { cable: at.cable, step: finished || next < 0 ? marks.length - 1 : next };
  }

  dispose(): void {
    for (const object of [...this.wires.map((w) => w.mesh), this.head, this.needle]) {
      object.removeFromParent();
      object.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
    }
    (this.needle.material as THREE.Material).dispose();
  }
}
