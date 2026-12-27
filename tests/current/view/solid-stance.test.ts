import { readFileSync } from "node:fs";
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import type { PolyMesh } from "../../../src/model/design.js";
import type { Tile, Vec3 } from "../../../src/model/route-result.js";
import { EXAMPLE_MESHES } from "../../../src/model/example-meshes.js";
import { importMesh } from "../../../src/pipeline/mesh-import.js";
import { baseOf, LYING, stanceOf } from "../../../src/view/solid-stance.js";
import { tilesScene } from "./net-dom.js";

const load = (file: string): Promise<PolyMesh> =>
  importMesh(file, new Uint8Array(readFileSync(new URL(`../../../public/examples/${file}`, import.meta.url))));

/** The file's faces as tiles, turned, moved and scaled as the core might have them */
function tilesOf({ vertices, faces }: PolyMesh, change: THREE.Matrix4): Tile[] {
  return faces.map((face) => ({ folded: face.map((v) => new THREE.Vector3(...vertices[v]!).applyMatrix4(change).toArray() as Vec3) }) as unknown as Tile);
}

const turned = new THREE.Matrix4().compose(
  new THREE.Vector3(40, -7, 12),
  new THREE.Quaternion().setFromEuler(new THREE.Euler(2.1, -0.8, 0.6)),
  new THREE.Vector3(37, 37, 37),
);
const L: PolyMesh = {
  vertices: [[0, 0, 0], [3, 0, 0], [3, 0, 1], [1, 0, 1], [1, 0, 2], [0, 0, 2], [0, 1.4, 0], [3, 1.4, 0], [3, 1.4, 1], [1, 1.4, 1], [1, 1.4, 2], [0, 1.4, 2]],
  faces: [[0, 1, 2, 3, 4, 5], [11, 10, 9, 8, 7, 6], [0, 6, 7, 1], [1, 7, 8, 2], [2, 8, 9, 3], [3, 9, 10, 4], [4, 10, 11, 5], [5, 11, 6, 0]],
};

/** Furthest that a corner is from any of the file's, once turned, moved to the same middle and scaled back */
function worst(mesh: PolyMesh, tiles: Tile[], turn: THREE.Quaternion, scale: number): number {
  const middle = (points: THREE.Vector3[]): THREE.Vector3 => new THREE.Box3().setFromPoints(points).getCenter(new THREE.Vector3());
  const file = mesh.vertices.map((v) => new THREE.Vector3(...v));
  const mine = tiles.flatMap((t) => t.folded.map((p) => new THREE.Vector3(...p).divideScalar(scale).applyQuaternion(turn)));
  const shift = middle(file).sub(middle(mine));
  return Math.max(...mine.map((p) => Math.min(...file.map((q) => q.distanceTo(p.clone().add(shift))))));
}

/** L with a slanted end, so that its mirror image is a different solid */
const slanted: PolyMesh = { ...L, vertices: L.vertices.map((v, i) => (i === 11 ? [0, 1.4, 2.6] : i === 10 ? [1, 1.4, 2.6] : v)) };
const mirrored: PolyMesh = { vertices: slanted.vertices.map(([x, y, z]) => [x, -y, z]), faces: slanted.faces.map((f) => [...f].reverse()) };

describe("stanceOf", () => {
  it.each(EXAMPLE_MESHES)("stands $title as its file has it", async ({ file }) => {
    const mesh = await load(file);
    const tiles = tilesOf(mesh, turned);
    expect(worst(mesh, tiles, stanceOf(tiles, mesh)!.turn, 37)).toBeLessThan(1e-5);
  });

  it("knows a solid with faces at two heights, and one whose wall is cut into two tiles", () => {
    const tiles = tilesOf(slanted, turned);
    const { turn } = stanceOf(tiles, slanted)!;
    expect(worst(slanted, tiles, turn, 37)).toBeLessThan(1e-6);
    // the floor, cut across where the file has no corner
    const cut: PolyMesh = { vertices: [...slanted.vertices, [2, 0, 0], [2, 1.4, 0]], faces: [...slanted.faces.filter((_, i) => i !== 2), [0, 6, 13, 12], [12, 13, 7, 1]] };
    expect(stanceOf(tilesOf(cut, turned), slanted)!.turn.angleTo(turn)).toBeLessThan(1e-6);
  });

  it("does not guess when the tiles are not the file's solid", async () => {
    const tower = await load("church-tower.stl");
    const simplified = { ...tower, vertices: tower.vertices.map(([x, y, z]) => [x, y, z * 1.1] as const) };
    const hole = { ...tower, faces: tower.faces.slice(1) };
    for (const other of [simplified, hole, await load("house.stl")]) expect(stanceOf(tilesOf(other, turned), tower)).toBeNull();
    expect(stanceOf(tilesOf(mirrored, turned), slanted)).toBeNull();
    const sheet: PolyMesh = { vertices: [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]], faces: [[0, 1, 2, 3]] };
    expect(stanceOf(tilesOf(sheet, turned), sheet)).toBeNull();
    expect(stanceOf([], tower)).toBeNull();
  });

  it("answers for the mesh it is given, also for tiles it has seen", async () => {
    const [house, cube] = [await load("house.stl"), await load("sample-cube.stl")];
    const tiles = tilesOf(house, turned);
    expect(stanceOf(tiles, cube)).toBeNull();
    const stance = stanceOf(tiles, house);
    expect(stance).not.toBeNull();
    expect(stanceOf(tiles, house)).toBe(stance);
  });

  it("looks from above and in front, from where several faces show", async () => {
    const { from } = stanceOf(tilesOf(L, turned), L)!;
    expect(from.length()).toBeCloseTo(1);
    expect(from.z).toBeGreaterThan(0.3);
    expect(from.y).toBeLessThan(0);
    const cube = await load("sample-cube.stl");
    const seen = stanceOf(tilesOf(cube, turned), cube)!.from;
    expect(Math.min(Math.abs(seen.x), Math.abs(seen.y), Math.abs(seen.z))).toBeGreaterThan(0.3);
  });
});

describe("baseOf", () => {
  const down = (tile: Tile, turn: THREE.Quaternion): number => new THREE.Vector3(...tile.rotation.map((row) => row[2])).applyQuaternion(turn).z;

  it("is the first tile for a solid lying on it", () => {
    for (const name of ["tetra", "cube"] as const) expect(baseOf(tilesScene(name).faces, LYING)).toBe(0);
  });

  it("is the floor of a solid stood as its file has it", async () => {
    const { faces } = tilesScene("cube");
    const { turn, from } = stanceOf(faces, await load("sample-cube.stl"))!;
    expect(down(faces[baseOf(faces, { turn, from })]!, turn)).toBeCloseTo(-1);
  });

  it("does not fail without tiles", () => expect(baseOf([], LYING)).toBe(0));
});
