import { add, cross, dot, length, normalize, scale, sub, type Vec3 as Point } from "../core/vec3.js";
import type { PatternTile, PolyMesh } from "../model/design.js";
import type { Vec2, Vec3 } from "../model/route-result.js";
import { assertGenusZero, condition, dropDegenerates, weldVertices } from "./conditioning.js";
import { angleDefects } from "./curvature.js";
import { cutHandles } from "./handle-cut.js";
import { buildTopology } from "./mesh.js";
import { planCuts } from "./plan-cuts.js";
import { placeSheet } from "./route-seams.js";
import { labelComponents } from "./sheet-components.js";
import { triangulate } from "./triangulate.js";
import { PipelineError, type Sheet, type TriMesh } from "./types.js";
import { ReliefBudgetError, seamedUnfold } from "./unfold.js";

/** mm. Points this near are the same, well above the rounding of the unfolding */
const SAME = 1e-4;
/** mm. A tile narrower than this at some place is in two */
const THREAD = 1e-3;
/** Share of the surface that vents may take */
const MOST_LOST = 0.5;
/** Share of the surface that is no gain */
const ROUNDING = 1e-6;
/** Plans of equal length to try where vents are needed, as each loses another part of the surface */
const PLANS = 16;
/** ms for the plans after the first */
const PLANNING_TIME = 3000;
/** mm round the sheet, as kiri leaves */
const MARGIN = 5;
/** Share of a mesh's extent by which the corners of a flat face may be off its plane, as in the core */
const OFF_PLANE = 1e-4;
/** mm. A tile's corners may be this far off its plane, within what the core takes for a flat tile */
const FLAT = 5e-4;
/** Share of the surface by which one tile may differ between a mesh and the tiles made of it */
const SAME_AREA = 1e-3;

type Triangle = [number, number, number];

/** A mesh and the tile each of its faces belongs to */
interface TiledMesh {
  mesh: TriMesh;
  tileOf: number[];
  /** mm for one unit of the mesh */
  scale: number;
}

/** A corner in both poses */
interface Corner {
  flat: Vec2;
  folded: Vec3;
}

type Ring = Corner[];

/** One piece of the surface, cut and laid flat */
interface Layout {
  parts: { tile: number; ring: Ring }[];
  vents: number;
  /** Share of the piece that vents left */
  left: number;
  width: number;
}

interface Attempt {
  /** Cut through tiles only where nothing else helps */
  wholeTiles: boolean;
  variant?: number;
  deadline?: number;
}

/** Why a surface has no cut and fold, in words for the user */
export class CutAndFoldError extends Error {}

/**
 * Cuts a surface of flat polygons and lays it out by the stages of kiri.
 * Polygons stay whole, as one rigid tile each, unless cutting through them loses less of the surface to vents.
 * Give the mesh the surface was made of to get the very sheet of kiri: the order and size of its triangles
 * decide between equal cuts and how the sheet lies. It is left aside if its flat faces are not the polygons.
 * Throws CutAndFoldError if a piece cannot be laid flat in one sheet, or little of the surface would be left.
 */
export function cutAndFold(surface: readonly PatternTile[], source?: PolyMesh): { pattern: PatternTile[]; notes: string[] } {
  let layouts: Layout[];
  try {
    layouts = piecesOf((source && tilesOf(source, surface)) ?? trianglesOf(surface)).map(layFlat);
  } catch (err) {
    throw err instanceof PipelineError ? new CutAndFoldError(reasonOf(err), { cause: err }) : err;
  }
  let right = 0;
  const rings = layouts.flatMap(({ parts, width }) => {
    const left = right;
    right += width;
    return parts.map((p) => p.ring.map(({ flat: [x, y], folded }): Corner => ({ flat: [x + left, y], folded })));
  });
  const pattern = atRest(rings).map((ring) => ({ flat: ring.map((c) => c.flat), folded: ring.map((c) => c.folded) }));

  const lost = layouts.some((l) => l.vents > 0) ? 1 - totalArea(pattern) / totalArea(surface) : 0;
  if (lost > MOST_LOST) throw new CutAndFoldError(`vents would remove ${percent(lost)} of the surface`);
  const partsLeft = new Map<number, number>();
  for (const { tile } of layouts.flatMap((l) => l.parts)) partsLeft.set(tile, (partsLeft.get(tile) ?? 0) + 1);
  const gone = surface.length - partsLeft.size;
  const split = [...partsLeft.values()].filter((n) => n > 1).length;
  return {
    pattern,
    notes: [
      ...(lost > 0 ? [`vents removed ${percent(lost)} of the surface${gone > 0 ? `, ${gone} of ${surface.length} tiles` : ""}`] : []),
      ...(split > 0 ? [`cuts and vents split ${split} ${split === 1 ? "tile" : "tiles"}`] : []),
    ],
  };
}

function reasonOf(err: PipelineError): string {
  if (err instanceof ReliefBudgetError) return "looking for cuts took too long";
  if (err.stage === "conditioning" || err.stage === "mesh") return "its faces do not join into a clean solid";
  return "no cuts and vents were found that lay it flat";
}

function trianglesOf(surface: readonly PatternTile[]): TiledMesh {
  const vertices: Point[] = [];
  const faces: Triangle[] = [];
  const tileOf: number[] = [];
  surface.forEach(({ flat, folded }, tile) => {
    const first = vertices.length;
    vertices.push(...folded.map(pointOf));
    for (const [a, b, c] of triangulate(flat)) {
      faces.push([a + first, b + first, c + first]);
      tileOf.push(tile);
    }
  });
  return { mesh: weldVertices({ vertices, faces }).mesh, tileOf, scale: 1 };
}

/** The triangles of a mesh as its file has them, grouped into the tiles of a surface, or null if they are other tiles or not flat */
function tilesOf({ vertices, faces }: PolyMesh, surface: readonly PatternTile[]): TiledMesh | null {
  const soup = { vertices: vertices.map(pointOf), faces: faces.flatMap(([a, ...rest]) => rest.slice(1).map((c, i): Triangle => [a!, rest[i]!, c])) };
  const { mesh } = dropDegenerates(weldVertices(soup).mesh);
  const { tileOf, off } = flatFaces(mesh);
  const scale = Math.sqrt(totalArea(surface) / meshArea(mesh));
  if (off * scale > FLAT) return null;
  const sizes = [...new Set(tileOf)].map((tile) => scale ** 2 * meshArea({ vertices: mesh.vertices, faces: mesh.faces.filter((_, f) => tileOf[f] === tile) }));
  sizes.sort((a, b) => a - b);
  const wanted = surface.map((t) => area(t.flat)).sort((a, b) => a - b);
  const same = sizes.length === wanted.length && sizes.every((size, i) => Math.abs(size - wanted[i]!) < SAME_AREA * totalArea(surface));
  return same ? { mesh, tileOf, scale } : null;
}

/** Numbers the flat faces of a mesh: triangles that join and lie in the plane of the largest of them, `off` it by at most so much */
function flatFaces({ vertices, faces }: TriMesh): { tileOf: number[]; off: number } {
  const planes = faces.map((face) => {
    const [a, b, c] = face.map((v) => vertices[v]!) as [Point, Point, Point];
    const normal = cross(sub(b, a), sub(c, a));
    return { a, size: length(normal), normal: normalize(normal) };
  });
  const spans = (["x", "y", "z"] as const).map((k) => vertices.reduce(([low, high], v) => [Math.min(low!, v[k]), Math.max(high!, v[k])], [Infinity, -Infinity]));
  const most = OFF_PLANE * Math.hypot(...spans.map(([low, high]) => high! - low!));
  const neighbours = neighboursOf(faces);
  const tileOf = faces.map(() => -1);
  let count = 0;
  let off = 0;
  for (const seed of [...faces.keys()].sort((f, g) => planes[g]!.size - planes[f]!.size)) {
    if (tileOf[seed] !== -1) continue;
    const { a, normal } = planes[seed]!;
    const height = (f: number): number => Math.max(...faces[f]!.map((v) => Math.abs(dot(normal, sub(vertices[v]!, a)))));
    const inPlane = (f: number): boolean => dot(normal, planes[f]!.normal) > 0 && height(f) <= most;
    const group = [seed];
    tileOf[seed] = count;
    for (const f of group) for (const g of neighbours[f]!) {
      if (tileOf[g] !== -1 || !inPlane(g)) continue;
      tileOf[g] = count;
      off = Math.max(off, height(g));
      group.push(g);
    }
    count++;
  }
  return { tileOf, off };
}

function piecesOf({ mesh, tileOf, scale }: TiledMesh): TiledMesh[] {
  const { count, label } = labelComponents(mesh);
  return Array.from({ length: count }, (_, piece) => ({
    mesh: { vertices: mesh.vertices, faces: mesh.faces.filter((_f, i) => label[i] === piece) },
    tileOf: tileOf.filter((_t, i) => label[i] === piece),
    scale,
  }));
}

/**
 * Takes the plan of kiri if that needs no vents and leaves every tile whole.
 * Else keeps tiles whole unless cutting through them saves more of the surface.
 */
function layFlat(piece: TiledMesh): Layout {
  const kiri = attempt(piece, { wholeTiles: false });
  if (!(kiri instanceof PipelineError) && kiri.vents === 0 && kiri.parts.length === new Set(piece.tileOf).size) return kiri;
  const first = attempt(piece, { wholeTiles: true });
  if (first instanceof ReliefBudgetError) throw first;
  const whole = bestPlan(piece, first, { wholeTiles: true, deadline: Date.now() + PLANNING_TIME });
  const fair = !(whole instanceof PipelineError) && whole.left >= 1 - MOST_LOST;
  if (fair && whole.vents === 0) return whole;
  const best = better(whole, fair ? kiri : bestPlan(piece, kiri, { wholeTiles: false, deadline: Date.now() + PLANNING_TIME }));
  if (best instanceof PipelineError) throw best;
  return best;
}

/** Tries other plans than the first until one needs no vents. */
function bestPlan(piece: TiledMesh, first: Layout | PipelineError, how: Attempt & { deadline: number }): Layout | PipelineError {
  let best = first;
  for (let variant = 1; variant < PLANS && Date.now() < how.deadline; variant++) {
    if (!(best instanceof PipelineError) && best.vents === 0) break;
    best = better(best, attempt(piece, { ...how, variant }));
  }
  return best;
}

function better(one: Layout | PipelineError, other: Layout | PipelineError): Layout | PipelineError {
  if (other instanceof PipelineError) return one;
  return one instanceof PipelineError || other.left > one.left + ROUNDING ? other : one;
}

function attempt(piece: TiledMesh, how: Attempt): Layout | PipelineError {
  try {
    return cutPiece(piece, how);
  } catch (err) {
    if (err instanceof PipelineError) return err;
    throw err;
  }
}

/** The stages of kiri up to the placed sheet, with its defaults, then the sheet in mm */
function cutPiece({ mesh: piece, tileOf, scale: mm }: TiledMesh, { wholeTiles, variant, deadline }: Attempt): Layout {
  const conditioned = condition(piece).mesh;
  if (conditioned.faces.length !== piece.faces.length) throw new PipelineError("conditioning", "a tile is too narrow to unfold");
  const spared = wholeTiles ? tileOf : undefined;
  const { mesh } = cutHandles(conditioned, spared);
  const topo = buildTopology(mesh);
  assertGenusZero(mesh, topo);
  const defects = angleDefects(mesh, topo);
  const plan = planCuts(mesh, topo, defects, { lambda: 0, strategy: "dart", tileOf: spared, variant });
  const sheet = placeSheet(seamedUnfold(mesh, topo, plan, defects, { tileOf: spared, deadline }), { mesh, topo, defects }, MARGIN / mm);
  const parts = matchCorners(rigidParts(sheet, { mesh, tileOf, scale: mm }));
  if (parts.some((p) => hangsByThread(p.ring))) throw new PipelineError("unfold", "a cut would leave a tile hanging by a thread");
  const left = parts.reduce((sum, { ring }) => sum + area(ring.map((c) => c.flat)), 0) / (meshArea(piece) * mm ** 2);
  return { parts, vents: sheet.vents.length, left, width: sheet.sheetRect.widthMm * mm };
}

/** Outlines of the sheet's rigid parts in mm, each after one it hangs from */
function rigidParts({ vertices, faces, goalPos, origVertex }: Sheet, source: TiledMesh): Layout["parts"] {
  const { scale: mm } = source;
  const cornersOf = (face: readonly number[]): string => [...face].sort((a, b) => a - b).join(" ");
  const uncut = new Map(source.mesh.faces.map((face, f) => [cornersOf(face), source.tileOf[f]!]));
  const tileAt = tileFinder(source);
  const tiles = faces.map((face) => uncut.get(cornersOf(face.map((v) => origVertex[v]!))) ?? tileAt(face.map((v) => goalPos[v]!)));
  const neighbours = neighboursOf(faces);

  const parts = grow(faces.length, (f) => neighbours[f]!.filter((g) => tiles[g] === tiles[f]));
  const partOf = new Map(parts.flatMap((part, i) => part.map((f) => [f, i] as const)));
  const order = grow(parts.length, (i) => parts[i]!.flatMap((f) => neighbours[f]!.map((g) => partOf.get(g)!))).flat();
  return order.map((i) => ({
    tile: tiles[parts[i]![0]!]!,
    ring: outlineOf(parts[i]!.map((f) => faces[f]!)).map((v): Corner => {
      const [flat, folded] = [vertices[v]!, goalPos[v]!];
      return { flat: [flat.x * mm, flat.y * mm], folded: [folded.x * mm, folded.y * mm, folded.z * mm] };
    }),
  }));
}

/** Which tile a triangle in the folded pose lies on */
function tileFinder({ mesh, tileOf }: TiledMesh): (triangle: readonly Point[]) => number {
  const planes = mesh.faces.map((face) => {
    const [a, b, c] = face.map((v) => mesh.vertices[v]!) as [Point, Point, Point];
    const normal = normalize(cross(sub(b, a), sub(c, a)));
    return { a, normal, sides: sidesOf([a, b, c]).map(([from, to]) => ({ from, inward: normalize(cross(normal, sub(to, from))) })) };
  });
  return ([a, b, c]) => {
    const middle = scale(add(add(a!, b!), c!), 1 / 3);
    const depths = planes.map((p) => Math.min(0, ...p.sides.map((s) => dot(s.inward, sub(middle, s.from)))) - Math.abs(dot(p.normal, sub(middle, p.a))));
    return tileOf[depths.indexOf(Math.max(...depths))]!;
  };
}

const pointOf = ([x, y, z]: Vec3): Point => ({ x, y, z });

/** For each face, those that share a side with it */
function neighboursOf(faces: readonly Triangle[]): number[][] {
  const across = new Map(faces.flatMap((face, f) => sidesOf(face).map(([a, b]) => [`${a} ${b}`, f] as const)));
  return faces.map((face) => sidesOf(face).flatMap(([a, b]) => across.get(`${b} ${a}`) ?? []));
}

/** Connected groups of the first `count` numbers, breadth first */
function grow(count: number, next: (item: number) => readonly number[]): number[][] {
  const seen = new Set<number>();
  const groups: number[][] = [];
  for (let start = 0; start < count; start++) {
    if (seen.has(start)) continue;
    seen.add(start);
    const group = [start];
    for (const item of group) for (const other of next(item)) {
      if (seen.has(other)) continue;
      seen.add(other);
      group.push(other);
    }
    groups.push(group);
  }
  return groups;
}

/** Corners round connected faces */
function outlineOf(faces: readonly Triangle[]): number[] {
  const sides = faces.flatMap(sidesOf);
  const known = new Set(sides.map(([a, b]) => `${a} ${b}`));
  const open = sides.filter(([a, b]) => !known.has(`${b} ${a}`));
  const next = new Map(open);
  const ring = [open[0]![0]];
  while (ring.length < next.size && next.get(ring.at(-1)!) !== ring[0]) ring.push(next.get(ring.at(-1)!)!);
  if (ring.length !== open.length) throw new PipelineError("unfold", "the cuts leave a tile with a hole");
  return ring;
}

/** Keeps a corner on a straight side only where another tile has one there, and adds those that are missing */
function matchCorners(parts: Layout["parts"]): Layout["parts"] {
  const turning = parts.map(({ tile, ring }) => ({ tile, ring: withoutStraight(ring) }));
  const sides = turning.flatMap(({ ring }) => sidesOf(ring));
  return turning.map(({ tile, ring }) => ({ tile, ring: sidesOf(ring).flatMap(([a, b]) => {
    const size = distance(a.folded, b.folded);
    const along = sides.flatMap(([c, d]) => {
      const [from, to] = [placeOn(a, b, d), placeOn(a, b, c)];
      return from !== null && to !== null && from < to && Math.min(to, size) - Math.max(from, 0) > SAME ? [from, to] : [];
    }).filter((t) => t > SAME && t < size - SAME).sort((s, t) => s - t);
    const places = along.filter((t, i) => i === 0 || t - along[i - 1]! > SAME);
    return [a, ...places.map((t): Corner => ({ flat: between(a.flat, b.flat, t / size), folded: between(a.folded, b.folded, t / size) }))];
  }) }));
}

/** Whether a corner nearly touches a side of its own tile that it is not on */
function hangsByThread(ring: Ring): boolean {
  const sides = sidesOf(ring.map((c) => c.flat));
  return ring.some(({ flat: p }) => sides.some(([a, b]) => p !== a && p !== b && toSide(p, a, b) < THREAD));
}

function toSide(p: Vec2, a: Vec2, b: Vec2): number {
  const t = ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / distance(a, b) ** 2;
  return distance(p, between(a, b, Math.min(Math.max(t, 0), 1)));
}

function withoutStraight(ring: Ring): Ring {
  const kept = [...ring];
  for (let i = 0; i < kept.length && kept.length > 3;) {
    const [a, p, b] = [kept.at(i - 1)!.flat, kept[i]!.flat, kept[(i + 1) % kept.length]!.flat];
    const off = Math.abs((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) / distance(a, b);
    if (off < SAME) kept.splice(i, 1);
    else i++;
  }
  return kept;
}

/** Distance of p from a on the folded line a to b, or null off the line */
function placeOn({ folded: a }: Corner, { folded: b }: Corner, { folded: p }: Corner): number | null {
  const size = distance(a, b);
  const t = a.reduce((sum, v, k) => sum + (p[k]! - v) * (b[k]! - v), 0) / size;
  return near(between(a, b, t / size), p) ? t : null;
}

/** Turns the folded pose so that the first tile stays where it lies flat */
function atRest(rings: readonly Ring[]): Ring[] {
  const first = rings[0]!;
  const [a, b] = first as [Corner, Corner, ...Corner[]];
  const seen = first.map((c) => sub(pointOf(c.folded), pointOf(a.folded)));
  const up = normalize(sidesOf(seen).reduce((sum, [p, q]) => add(sum, cross(p, q)), { x: 0, y: 0, z: 0 }));
  const along = normalize(seen[1]!);
  const left = cross(up, along);
  const size = distance(a.flat, b.flat);
  const [ux, uy] = [(b.flat[0] - a.flat[0]) / size, (b.flat[1] - a.flat[1]) / size];
  return rings.map((ring) => ring.map(({ flat, folded }) => {
    const p = sub(pointOf(folded), pointOf(a.folded));
    const [s, t] = [dot(p, along), dot(p, left)];
    return { flat, folded: [a.flat[0] + s * ux - t * uy, a.flat[1] + s * uy + t * ux, dot(p, up)] };
  }));
}

const percent = (share: number): string => `${(100 * share).toFixed(share < 0.1 ? 1 : 0)}%`;

const area = (ring: readonly Vec2[]): number => sidesOf(ring).reduce((sum, [a, b]) => sum + a[0] * b[1] - b[0] * a[1], 0) / 2;

function meshArea({ vertices, faces }: TriMesh): number {
  return faces.reduce((sum, [a, b, c]) => sum + length(cross(sub(vertices[b]!, vertices[a]!), sub(vertices[c]!, vertices[a]!))) / 2, 0);
}

const totalArea = (tiles: readonly PatternTile[]): number => tiles.reduce((sum, t) => sum + area(t.flat), 0);

const sidesOf = <T>(ring: readonly T[]): [T, T][] => ring.map((p, i) => [p, ring[(i + 1) % ring.length]!]);

const distance = (p: readonly number[], q: readonly number[]): number => Math.hypot(...p.map((v, k) => v - q[k]!));
const near = (p: readonly number[], q: readonly number[]): boolean => distance(p, q) < SAME;
const between = <P extends Vec2 | Vec3>(p: P, q: P, t: number): P => p.map((v, k) => v + t * (q[k]! - v)) as unknown as P;
