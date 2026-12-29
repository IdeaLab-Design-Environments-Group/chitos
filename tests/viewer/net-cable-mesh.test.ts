import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { makePaints, mergePieces, type Piece, wireGeometry } from "../../src/viewer/net-cable-mesh.js";

const corner = (geometry: THREE.BufferGeometry, name: string, k: number): THREE.Vector3 =>
  new THREE.Vector3().fromBufferAttribute(geometry.getAttribute(name), geometry.index!.getX(k));

describe("wireGeometry", () => {
  it("is a closed tube that faces outwards, as thick and long as its path", () => {
    const wire = wireGeometry([[0, 0, 0], [10, 0, 0], [10, 10, 3], [10, 10, -4]], 0.35)!;
    let volume = 0;
    const open = new Map<string, number>();
    for (let k = 0; k < wire.index!.count; k += 3) {
      const [a, b, c] = [0, 1, 2].map((i) => corner(wire, "position", k + i)) as [THREE.Vector3, THREE.Vector3, THREE.Vector3];
      const across = b.clone().sub(a).cross(c.clone().sub(a));
      expect(across.dot(corner(wire, "normal", k))).toBeGreaterThan(0);
      volume += a.dot(b.clone().cross(c)) / 6;
      const names = [a, b, c].map((p) => p.toArray().map((v) => (v + 0).toFixed(4).replace("-0.0000", "0.0000")).join());
      names.forEach((from, i) => {
        const to = names[(i + 1) % 3]!;
        const [edge, sign] = from < to ? [`${from} ${to}`, 1] : [`${to} ${from}`, -1];
        open.set(edge, (open.get(edge) ?? 0) + sign);
      });
    }
    expect([...open.values()].filter(Boolean)).toEqual([]);
    const length = 10 + Math.hypot(10, 3) + 7;
    expect(volume / (Math.PI * 0.35 ** 2 * length)).toBeGreaterThan(0.9);
    expect(volume / (Math.PI * 0.35 ** 2 * length)).toBeLessThan(1);
  });

  it("is nothing for a path without length", () => {
    expect(wireGeometry([], 1)).toBeNull();
    expect(wireGeometry([[1, 2, 3]], 1)).toBeNull();
  });
});

describe("mergePieces", () => {
  it("places and colours each piece, keeps their order and says where each ends", () => {
    const geometry = new THREE.BoxGeometry(2, 2, 2);
    const at = new THREE.Matrix4().makeRotationZ(Math.PI / 2).setPosition(10, 0, 0);
    const pieces: Piece[] = [
      { paint: "metal", color: "#ff0000", geometry },
      { paint: "wire", color: "#00ff00", geometry },
      { paint: "metal", color: "#0000ff", geometry: geometry.toNonIndexed(), at },
    ];
    const paints = makePaints();
    const merged = mergePieces(pieces, paints);
    expect(merged.map((m) => m.mesh.material)).toEqual([paints.metal, paints.wire]);
    const { mesh, ends, pieces: own } = merged[0]!;
    expect(own).toEqual([pieces[0], pieces[2]]);
    expect(ends).toEqual([36, 72]);
    for (let k = 0; k < 72; k++) {
      const second = k >= 36;
      expect(corner(mesh.geometry, "color", k).toArray()).toEqual(second ? [0, 0, 1] : [1, 0, 0]);
      const plain = (name: string): THREE.Vector3 => corner(geometry, name, k % 36);
      const [position, normal] = second ? [plain("position").applyMatrix4(at), plain("normal").transformDirection(at)] : [plain("position"), plain("normal")];
      expect(corner(mesh.geometry, "position", k).distanceTo(position)).toBeLessThan(1e-6);
      expect(corner(mesh.geometry, "normal", k).distanceTo(normal)).toBeLessThan(1e-6);
    }
  });
});
