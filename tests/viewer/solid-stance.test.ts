import * as THREE from "three";
import { describe, expect, it } from "vitest";
import type { PatternTile } from "../../src/schema/design.js";
import type { Tile } from "../../src/schema/route-result.js";
import { baseOf, LYING, stanceOf } from "../../src/viewer/solid-stance.js";
import { SURFACES } from "../fixtures/folded-tiles.js";
import { stood, tilesScene } from "../fixtures/net-dom.js";

const turn = new THREE.Quaternion().setFromEuler(new THREE.Euler(2.1, -0.8, 0.6));
const down = (tile: Tile, by: THREE.Quaternion): number => new THREE.Vector3(...tile.rotation.map((row) => row[2])).applyQuaternion(by).z;

describe("stanceOf", () => {
  it.each(["tetra", "cube"] as const)("turns the lying tiles of the %s to where their pattern stands them", (name) => {
    const { faces } = tilesScene(name);
    expect(stanceOf(stood(faces, turn)).turn.angleTo(turn)).toBeLessThan(1e-4);
  });

  it("does not mind where the pattern lies", () => {
    const moved = stood(tilesScene("cube").faces, turn).map(({ flat, folded }): PatternTile => ({ flat, folded: folded.map(([x, y, z]) => [x + 40, y - 7, z + 12]) }));
    expect(stanceOf(moved).turn.angleTo(turn)).toBeLessThan(1e-4);
  });

  it("answers the same for a pattern it has seen", () => {
    const pattern = stood(tilesScene("cube").faces, turn);
    expect(stanceOf(pattern)).toBe(stanceOf(pattern));
  });

  it("leaves tiles without a pattern lying", () => {
    expect(stanceOf(null)).toBe(LYING);
    expect(stanceOf([])).toBe(LYING);
  });

  it("looks from above and in front, from where several faces show", () => {
    for (const name of ["l-prism", "cube"]) {
      const { from } = stanceOf(SURFACES[name]!);
      expect(from.length()).toBeCloseTo(1);
      expect(from.z).toBeGreaterThan(0.3);
      expect(from.y).toBeLessThan(0);
      expect(Math.abs(from.x)).toBeGreaterThan(0.3);
    }
  });
});

describe("baseOf", () => {
  it("is the first tile for a solid lying on it", () => {
    for (const name of ["tetra", "cube"] as const) expect(baseOf(tilesScene(name).faces, LYING)).toBe(0);
  });

  it("is the floor of a solid as its pattern stands it", () => {
    const { faces } = tilesScene("cube");
    const stance = stanceOf(stood(faces, new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2)));
    expect(down(faces[baseOf(faces, stance)]!, stance.turn)).toBeCloseTo(-1);
  });

  it("does not fail without tiles", () => expect(baseOf([], LYING)).toBe(0));
});
