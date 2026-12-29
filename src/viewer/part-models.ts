import * as THREE from "three";
import type { Vec2 } from "../schema/route-result.js";

/** A footprint's 3D model with the placement its KiCad footprint gives it. mm and degrees. */
export interface PartModel {
  source: string;
  offset: [number, number, number];
  scale: [number, number, number];
  rotate: [number, number, number];
  meshes: { color: [number, number, number] | null; position: number[]; normal: number[] | null; index: number[] }[];
}

const DEFAULT_COLOR = "#b0b4ba";

/** KiCad turns models the other way round: scale, then -x, -y, -z rotations, then offset */
export function modelMatrix({ offset, scale, rotate }: PartModel): THREE.Matrix4 {
  const [x, y, z] = rotate.map((r) => THREE.MathUtils.degToRad(-r)) as [number, number, number];
  const turn = new THREE.Quaternion().setFromEuler(new THREE.Euler(x, y, z, "ZYX"));
  return new THREE.Matrix4().compose(new THREE.Vector3(...offset), turn, new THREE.Vector3(...scale));
}

/** Footprint frame onto a tile: x along the part's axis, standing on height z */
export function partMatrix(pos: Vec2, axis: Vec2, z: number): THREE.Matrix4 {
  const x = new THREE.Vector3(axis[0], axis[1], 0).normalize();
  return new THREE.Matrix4()
    .makeBasis(x, new THREE.Vector3(-x.y, x.x, 0), new THREE.Vector3(0, 0, 1))
    .setPosition(pos[0], pos[1], z);
}

/** One colour of a model, in its footprint's frame */
export interface PartMesh {
  color: THREE.Color;
  geometry: THREE.BufferGeometry;
}

function buildMeshes(model: PartModel): PartMesh[] {
  const placed = modelMatrix(model);
  return model.meshes.map(({ color, position, normal, index }) => {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
    geometry.setIndex(index);
    if (normal) geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normal, 3));
    else geometry.computeVertexNormals();
    return { color: color ? new THREE.Color(...color) : new THREE.Color(DEFAULT_COLOR), geometry: geometry.applyMatrix4(placed) };
  });
}

const models = new Map<string, PartMesh[] | null>();
const loading = new Map<string, Promise<boolean>>();

async function load(footprint: string): Promise<boolean> {
  let meshes: PartMesh[] | null = null;
  try {
    const response = await fetch(`parts/${encodeURIComponent(footprint)}.json`);
    // a dev server answers a missing file with the page itself, which does not parse
    if (response.ok) meshes = buildMeshes((await response.json()) as PartModel);
  } catch {
    meshes = null;
  }
  models.set(footprint, meshes);
  loading.delete(footprint);
  return meshes !== null;
}

/** Fetch the models not asked for before. True when at least one arrived. */
export async function loadPartModels(footprints: Iterable<string>): Promise<boolean> {
  const missing = [...new Set(footprints)].filter((f) => !models.has(f));
  const arrived = await Promise.all(missing.map((f) => {
    const request = loading.get(f) ?? load(f);
    loading.set(f, request);
    return request;
  }));
  return arrived.includes(true);
}

/** The loaded model, or null for a footprint without one */
export function partMeshes(footprint: string): readonly PartMesh[] | null {
  return models.get(footprint) ?? null;
}
