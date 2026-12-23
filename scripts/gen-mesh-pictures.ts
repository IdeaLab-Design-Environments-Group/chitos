import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { EXAMPLE_MESHES } from "../src/model/example-meshes.js";
import type { PolyMesh } from "../src/model/design.js";
import type { Vec3 } from "../src/model/route-result.js";
import { importMesh } from "../src/pipeline/mesh-import.js";

const EXAMPLES = resolve(import.meta.dirname, "../public/examples");
const SIZE = 240;
const MARGIN = 24;
const LIT = [223, 230, 245];
const DARK = [127, 142, 168];
const EDGE = "#4b515b";
/** Degrees about the vertical; the first is used unless another shows clearly more of the model */
const YAWS = [-32, -62, 28, 62];
const CLEARLY = 1.15;
const PITCH = (24 * Math.PI) / 180;

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: Vec3): Vec3 => {
  const length = Math.hypot(...a) || 1;
  return [a[0] / length, a[1] / length, a[2] / length];
};

/** z up, seen from the front, a little from the side and from above. x right, y up, z towards the viewer. */
const toView = (yaw: number) => ([x, y, z]: Vec3): Vec3 => {
  const [right, away] = [x * Math.cos(yaw) - y * Math.sin(yaw), x * Math.sin(yaw) + y * Math.cos(yaw)];
  return [right, z * Math.cos(PITCH) + away * Math.sin(PITCH), z * Math.sin(PITCH) - away * Math.cos(PITCH)];
};

/** Favours several planes in sight over one large one */
function shownBy({ vertices, faces }: PolyMesh, yaw: number): number {
  const seen = vertices.map(toView(yaw));
  const planes = new Map<string, number>();
  for (const face of faces) {
    const [a, b, c] = [seen[face[0]!]!, seen[face[1]!]!, seen[face[2]!]!];
    const n = cross(sub(b, a), sub(c, a));
    if (n[2] <= 0) continue;
    const plane = unit(n).map((x) => x.toFixed(2)).join();
    planes.set(plane, (planes.get(plane) ?? 0) + n[2]);
  }
  return [...planes.values()].reduce((sum, area) => sum + Math.sqrt(area), 0);
}

function bestYaw(mesh: PolyMesh): number {
  const [first, ...others] = YAWS.map((degrees) => (degrees * Math.PI) / 180);
  return others.reduce((best, yaw) => (shownBy(mesh, yaw) > CLEARLY * shownBy(mesh, best) ? yaw : best), first!);
}

function picture(mesh: PolyMesh): string {
  const { vertices, faces } = mesh;
  const seen = vertices.map(toView(bestYaw(mesh)));
  const key = (v: number): string => vertices[v]!.map((c) => c.toFixed(4)).join();
  const drawn = faces.map((face) => {
    const corners = face.map((v) => seen[v]!);
    const normal = unit(cross(sub(corners[1]!, corners[0]!), sub(corners[2]!, corners[0]!)));
    return { face, corners, normal, depth: corners.reduce((sum, p) => sum + p[2], 0) / corners.length };
  }).filter((f) => f.normal[2] > 1e-3).sort((a, b) => a.depth - b.depth);

  // an edge between two faces of one plane is not drawn
  const normals = new Map<string, Vec3[]>();
  const edgesOf = (face: readonly number[]): [number, number][] => face.map((v, i) => [v, face[(i + 1) % face.length]!]);
  const edgeKey = ([a, b]: [number, number]): string => [key(a), key(b)].sort().join("|");
  for (const { face, normal } of drawn) for (const e of edgesOf(face)) normals.set(edgeKey(e), [...(normals.get(edgeKey(e)) ?? []), normal]);
  const isFold = (e: [number, number]): boolean => {
    const [a, b] = normals.get(edgeKey(e))!;
    return !b || dot(a!, b) < 0.9999;
  };

  const xs = drawn.flatMap((f) => f.corners.map((p) => p[0]));
  const ys = drawn.flatMap((f) => f.corners.map((p) => p[1]));
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const scale = (SIZE - 2 * MARGIN) / Math.max(x1 - x0, y1 - y0);
  const at = ([x, y]: Vec3): string => `${(SIZE / 2 + scale * (x - (x0 + x1) / 2)).toFixed(1)} ${(SIZE / 2 - scale * (y - (y0 + y1) / 2)).toFixed(1)}`;
  const light = unit([0.4, 0.75, 0.55]);
  const shapes = drawn.flatMap(({ face, corners, normal }) => {
    const t = Math.max(0, dot(normal, light));
    const color = `rgb(${LIT.map((lit, i) => Math.round(DARK[i]! + t * (lit - DARK[i]!))).join()})`;
    const outline = edgesOf(face).filter(isFold).map(([a, b]) => `M${at(seen[a]!)}L${at(seen[b]!)}`).join("");
    return [
      `<path d="M${corners.map(at).join("L")}Z" fill="${color}" stroke="${color}" stroke-width=".6"/>`,
      ...(outline ? [`<path d="${outline}" stroke="${EDGE}" stroke-width="1.6" stroke-linecap="round"/>`] : []),
    ];
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${SIZE} ${SIZE}">\n${shapes.join("\n")}\n</svg>\n`;
}

mkdirSync(resolve(EXAMPLES, "pictures"), { recursive: true });
for (const { slug, file } of EXAMPLE_MESHES) {
  const mesh = await importMesh(file, new Uint8Array(readFileSync(resolve(EXAMPLES, file))));
  writeFileSync(resolve(EXAMPLES, "pictures", `${slug}.svg`), picture(mesh));
}
