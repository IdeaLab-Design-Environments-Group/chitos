import * as THREE from "three";
import { ConvexGeometry } from "three/examples/jsm/geometries/ConvexGeometry.js";
import { cableSizes, TILE_THICK, wireShape } from "../threading/cable-geometry.js";
import { foldPoses, type Pose } from "../geometry/fold-pose.js";
import { bodyOutline, padOutline, stadium } from "../fabrication/net-outlines.js";
import type { NetScene } from "../design/net-scene.js";
import { printedTiles } from "../fabrication/printed-tile.js";
import type { PogoConnector, RoutedComponent, RouteResult, Vec2, Vec3 } from "../schema/route-result.js";
import { cablePieces, makePaints, mergePieces, type Piece } from "./net-cable-mesh.js";
import {
  BODY_COLOR, CELL_COLOR, CLOTH_COLOR, FEMALE_COLOR, GOLD_COLOR, HINGE_COLOR, HOLE_COLOR, HOUSING_COLOR, MAGNET_COLOR, netColor,
  PAD_COLOR, TILE_COLOR,
} from "./net-shapes.js";
import { partMatrix, partMeshes } from "./part-models.js";

export interface ModelLayers {
  cables: boolean;
  parts: boolean;
  connectors: boolean;
}

/** Keeps coplanar layers from flickering */
const LIFT = 0.04;
/** Cosine below which a housing counts as square to its tile */
const SQUARE = 0.02;
/** Not in the footprint */
const BODY_HEIGHT = 1;
const CELL_HEIGHT = 3.2;
const TAIL_RADIUS = 0.35;
/** Solder tails stand this far out of the tile */
const TAIL_PROUD = 1;
const CONTACT_RADIUS = 0.5;
const INSET_DEPTH = 0.15;
/** Dark edge drawn round a drilled hole */
const RIM = 0.25;
const HOLE_SIDES = 24;
/** Cosine of the turn from which an upright edge of a tile is drawn */
const SHARP = Math.cos((40 * Math.PI) / 180);
const EDGE_COLOR = "#8f98a6";
/** Along z, from -0.5 to 0.5 */
const CYLINDER = new THREE.CylinderGeometry(1, 1, 1, 32).rotateX(Math.PI / 2);

function matte(color: string, roughness: number, opacity = 1): THREE.MeshStandardMaterial {
  const clear = opacity < 1;
  return new THREE.MeshStandardMaterial({ color, roughness, side: THREE.DoubleSide, transparent: clear, opacity, depthWrite: !clear });
}

/** The cloth has no thickness, so one pass shows both sides of it */
const cloth = (roughness: number, opacity?: number): THREE.MeshStandardMaterial =>
  Object.assign(matte(CLOTH_COLOR, roughness, opacity), { forceSinglePass: true, polygonOffset: true, polygonOffsetFactor: 4, polygonOffsetUnits: 4 });

/** Tiles are see-through where there is wiring to be seen */
export function makeMaterials() {
  return {
    solid: { cloth: cloth(0.9), tile: matte(TILE_COLOR, 0.6) },
    clear: { cloth: cloth(0.6, 0.2), tile: matte(TILE_COLOR, 0.6, 0.28) },
    riser: matte(TILE_COLOR, 0.6, 0.55),
    edge: new THREE.LineBasicMaterial({ color: EDGE_COLOR, transparent: true, opacity: 0.6 }),
    hinge: new THREE.LineBasicMaterial({ color: HINGE_COLOR }),
    paints: makePaints(),
  };
}

export type Materials = ReturnType<typeof makeMaterials>;

export function disposeMaterials({ solid, clear, riser, edge, hinge, paints }: Materials): void {
  for (const material of [solid.cloth, solid.tile, clear.cloth, clear.tile, riser, edge, hinge, ...Object.values(paints)]) material.dispose();
}

function toMatrix({ rotation: r, offset: o }: Pose): THREE.Matrix4 {
  return new THREE.Matrix4().set(
    r[0][0], r[0][1], r[0][2], o[0],
    r[1][0], r[1][1], r[1][2], o[1],
    r[2][0], r[2][1], r[2][2], o[2],
    0, 0, 0, 1,
  );
}

/** Flat faces between two heights, the outline counterclockwise and each hole clockwise */
function slab(outline: readonly Vec2[], bottom: number, top: number, holes: readonly (readonly Vec2[])[] = []): THREE.BufferGeometry {
  const loops = [outline, ...holes].map((loop) => loop.map(([x, y]) => new THREE.Vector2(x, y)));
  const corners = loops.flat();
  const position: number[] = [];
  const add = ({ x, y }: THREE.Vector2, z: number): void => void position.push(x, y, z);
  for (const [a, b, c] of THREE.ShapeUtils.triangulateShape(loops[0]!, loops.slice(1)) as [number, number, number][]) {
    for (const k of [a, b, c]) add(corners[k]!, top);
    for (const k of [c, b, a]) add(corners[k]!, bottom);
  }
  for (const loop of loops) loop.forEach((a, k) => {
    const b = loop[(k + 1) % loop.length]!;
    for (const [p, z] of [[a, bottom], [b, bottom], [b, top], [a, bottom], [b, top], [a, top]] as const) add(p, z);
  });
  const geometry = new THREE.BufferGeometry().setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  geometry.computeVertexNormals();
  return geometry;
}

/** The outlines of a tile from above and below, and its upright edges */
function edgesOf(plate: readonly Vec2[], holes: readonly (readonly Vec2[])[]): Vec3[] {
  const out: Vec3[] = [];
  for (const loop of [plate, ...holes]) loop.forEach(([x, y], i) => {
    const [u, v] = loop[(i + 1) % loop.length]!;
    for (const z of [0, TILE_THICK]) out.push([x, y, z], [u, v, z]);
    const [s, t] = loop[(i + loop.length - 1) % loop.length]!;
    const cosine = ((u - x) * (x - s) + (v - y) * (y - t)) / (Math.hypot(u - x, v - y) * Math.hypot(x - s, y - t));
    if (cosine <= SHARP) out.push([x, y, 0], [x, y, TILE_THICK]);
  });
  return out;
}

/** Lines between these points, two and two */
const lines = (ends: readonly Vec3[], material: THREE.Material): THREE.LineSegments =>
  new THREE.LineSegments(new THREE.BufferGeometry().setAttribute("position", new THREE.Float32BufferAttribute(ends.flat(), 3)), material);

/** Where CYLINDER is a disc between two heights */
function disc([x, y]: Vec2, radius: number, from: number, to: number): THREE.Matrix4 {
  return new THREE.Matrix4().makeScale(radius, radius, Math.abs(to - from)).setPosition(x, y, (from + to) / 2);
}

/** Where CYLINDER is a rod between two points */
function rod(from: THREE.Vector3, to: THREE.Vector3, radius: number): THREE.Matrix4 {
  const along = to.clone().sub(from);
  const length = along.length();
  const turn = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), along.divideScalar(length));
  return new THREE.Matrix4().compose(from.clone().add(to).multiplyScalar(0.5), turn, new THREE.Vector3(radius, radius, length));
}

interface Drilled {
  pos: Vec2;
  radius: number;
}

/** Clockwise */
const holeOutline = ({ pos: [x, y], radius }: Drilled): Vec2[] =>
  Array.from({ length: HOLE_SIDES }, (_, i) => {
    const angle = (-2 * Math.PI * i) / HOLE_SIDES;
    return [x + radius * Math.cos(angle), y + radius * Math.sin(angle)];
  });

function partPieces(part: RoutedComponent): Piece[] {
  const top = TILE_THICK + LIFT;
  const pads = part.pads.map((pad): Piece => pad.round
    ? { paint: "pad", color: PAD_COLOR, geometry: CYLINDER, at: disc(pad.pos, pad.size[0] / 2, TILE_THICK, top) }
    : { paint: "pad", color: PAD_COLOR, geometry: slab(padOutline(part, pad), TILE_THICK, top) });
  const model = partMeshes(part.footprint);
  const at = partMatrix(part.pos, part.axis, top);
  const body: Piece[] = model
    ? model.map((mesh) => ({ paint: "fab", ...mesh, at }))
    : [{ paint: "body", color: BODY_COLOR, geometry: slab(bodyOutline(part), top, top + BODY_HEIGHT) }];
  if (!part.cell) return [...pads, ...body];
  const seat = top + (model ? 0 : BODY_HEIGHT) + LIFT;
  return [...pads, ...body, { paint: "metal", color: CELL_COLOR, geometry: CYLINDER, at: disc(part.cell.pos, part.cell.radius, seat, seat + CELL_HEIGHT) }];
}

/**
 * A scene as three.js objects: one group per tile, posed by setFold(). Build a new one when the scene changes.
 * Solid pieces are merged per tile, layer and paint. See-through ones stay apart, since they are drawn far to near.
 */
export class NetModel {
  readonly group = new THREE.Group();
  private readonly tiles: THREE.Group[];
  private readonly layers: Record<keyof ModelLayers, THREE.Object3D[]> = { cables: [], parts: [], connectors: [] };

  /** `base` is the tile that stays in its folded place while the others move */
  constructor(private readonly scene: NetScene, readonly materials: Materials, private readonly base = 0, cables = true) {
    this.tiles = scene.faces.map(() => {
      const group = new THREE.Group();
      group.matrixAutoUpdate = false;
      return group;
    });
    this.group.add(...this.tiles);
    this.addTiles();
    const parts = this.perTile<Piece>();
    for (const part of scene.components) parts[part.face]!.push(...partPieces(part));
    this.addLayer("parts", parts);
    if (scene.result) {
      if (cables) this.addLayer("cables", this.cables(scene.result));
      this.addConnectors(scene.result);
    }
    this.setFold(1);
  }

  /** The group that moves with a tile, in flat-net coordinates with z up from its inner side */
  tile(index: number): THREE.Group {
    return this.tiles[index]!;
  }

  setFold(t: number): void {
    const { faces } = this.scene;
    const poses = foldPoses(faces, t).map(toMatrix);
    if (poses.length === 0) return;
    const back = toMatrix(faces[this.base]!).multiply(poses[this.base]!.clone().invert());
    this.tiles.forEach((tile, i) => {
      tile.matrix.multiplyMatrices(back, poses[i]!);
      tile.matrixWorldNeedsUpdate = true;
    });
  }

  setLayers(layers: ModelLayers): void {
    for (const key of ["cables", "parts", "connectors"] as const) for (const object of this.layers[key]) object.visible = layers[key];
  }

  /** The materials belong to the view */
  dispose(): void {
    this.group.removeFromParent();
    this.group.traverse((object) => (object as THREE.Mesh).geometry?.dispose());
  }

  private perTile<T>(): T[][] {
    return this.scene.faces.map(() => []);
  }

  private put(face: number, layer: keyof ModelLayers, object: THREE.Object3D): void {
    object.name = layer;
    this.tiles[face]!.add(object);
    this.layers[layer].push(object);
  }

  private addLayer(layer: keyof ModelLayers, pieces: readonly Piece[][]): void {
    pieces.forEach((own, face) => {
      for (const { mesh } of mergePieces(own, this.materials.paints)) this.put(face, layer, mesh);
    });
  }

  /** Per tile, the holes for cables and for solder tails */
  private drillings(): Drilled[][] {
    const out = this.perTile<Drilled>();
    const { result } = this.scene;
    if (!result) return out;
    const { holeRadius } = cableSizes(result.params);
    for (const hole of result.holes) if (hole.through) out[hole.face]!.push({ pos: hole.pos, radius: holeRadius });
    for (const { used, pairs } of result.pogoConnectors) for (const id of used ? pairs : []) {
      const { pin, pad } = result.pogoPairs[id]!;
      for (const { face, pos } of [pin, pad]) out[face]!.push({ pos, radius: TAIL_RADIUS + 0.1 });
    }
    return out;
  }

  private addTiles(): void {
    const { materials, scene } = this;
    const { cloth, tile: plate } = scene.components.length === 0 && !scene.result ? materials.solid : materials.clear;
    const plates = printedTiles(scene);
    const drilled = this.drillings();
    scene.faces.forEach(({ flat, sides }, i) => {
      const holes = drilled[i]!.map(holeOutline);
      const solid = new THREE.Mesh(slab(plates[i]!, 0, TILE_THICK, holes), plate);
      solid.name = "tile";
      const rims = drilled[i]!.flatMap(({ pos: [x, y], radius }) => {
        const geometry = new THREE.RingGeometry(radius, radius + RIM, HOLE_SIDES);
        return [-LIFT, TILE_THICK + LIFT].map((z): Piece => ({ paint: "rim", color: HOLE_COLOR, geometry, at: new THREE.Matrix4().makeTranslation(x, y, z) }));
      });
      const hinges = sides.flatMap(({ kind }, k) => (kind === "hinge" ? [flat[k]!, flat[(k + 1) % flat.length]!] : []));
      this.tiles[i]!.add(
        new THREE.Mesh(new THREE.ShapeGeometry(new THREE.Shape(flat.map(([x, y]) => new THREE.Vector2(x, y)))), cloth),
        solid,
        lines(edgesOf(plates[i]!, holes), materials.edge),
        lines(hinges.map(([x, y]) => [x, y, 0]), materials.hinge),
        ...mergePieces(rims, materials.paints).map(({ mesh }) => mesh),
      );
    });
  }

  private cables(result: RouteResult): Piece[][] {
    const { wireRadius } = cableSizes(result.params);
    const laid = this.perTile<Vec3[]>();
    const pieces = this.perTile<Piece>();
    for (const { net, cables } of result.threading) for (const cable of cables) {
      const face = cable.steps[0]?.at.face;
      if (face === undefined) continue;
      const wire = wireShape(cable, laid[face]!, wireRadius);
      laid[face]!.push(wire.path);
      const { start, rest } = cablePieces(wire, wireRadius, netColor(this.scene.colors, net));
      pieces[face]!.push(...start, ...rest);
    }
    return pieces;
  }

  /** Female under its tile, on a spacer where the joint needs one; male on a riser on the other tile, face to face */
  private addConnectors(result: RouteResult): void {
    const pieces = this.perTile<Piece>();
    const riser = (face: number, geometry: THREE.BufferGeometry): void => this.put(face, "connectors", new THREE.Mesh(geometry, this.materials.riser));
    const gold = (at: THREE.Matrix4): Piece => ({ paint: "metal", color: GOLD_COLOR, geometry: CYLINDER, at });
    for (const c of result.pogoConnectors) {
      if (!c.used) continue;
      const { female, male } = c;
      const pairs = c.pairs.map((id) => result.pogoPairs[id]!);
      const pins = pairs.map((p) => p.pad.pos);
      const femaleRim = stadium(female.pos, female.dir, c.femaleLength, c.femaleWidth);
      // clear of the tile's inner side, which would flicker through
      const seat = Math.min(-LIFT, c.femaleHeight - c.standoff);
      pieces[female.face]!.push(...housing(c, femaleRim, FEMALE_COLOR, seat, -c.standoff, pins));
      if (seat < -2 * LIFT) riser(female.face, slab(femaleRim, seat + LIFT, -LIFT));

      // the male half is laid out in the female's tile frame, where the two mate, then carried by its own tile
      const toMale = toMatrix(this.scene.faces[male.face]!).invert().multiply(toMatrix(this.scene.faces[female.face]!));
      const back = -c.standoff - c.maleHeight;
      // a hair small, so that a side lying on the tile does not flicker through it
      const maleRim = stadium(female.pos, female.dir, c.length - 2 * LIFT, c.width - 2 * LIFT);
      for (const piece of housing(c, maleRim, HOUSING_COLOR, back, -c.standoff, pins)) {
        pieces[male.face]!.push({ ...piece, at: toMale.clone().multiply(piece.at ?? new THREE.Matrix4()) });
      }
      // nothing to fill when the housing stands square on the tile
      if (Math.abs(toMale.elements[10]!) > SQUARE) {
        const rim = maleRim.map(([x, y]) => new THREE.Vector3(x, y, back - LIFT).applyMatrix4(toMale));
        riser(male.face, new ConvexGeometry([...rim, ...rim.map(({ x, y }) => new THREE.Vector3(x, y, -LIFT))]));
      }
      for (const { pin, pad, riser: height } of pairs) {
        pieces[female.face]!.push(gold(disc(pad.pos, TAIL_RADIUS, seat, TILE_THICK + TAIL_PROUD)));
        pieces[male.face]!.push(gold(disc(pin.pos, TAIL_RADIUS, -height, TILE_THICK + TAIL_PROUD)));
        const exit = new THREE.Vector3(...pad.pos, back).applyMatrix4(toMale);
        const bend = new THREE.Vector3(...pin.pos, -height);
        // where the housing would cover the hole, it lies further out and the wire bends over to it
        if (exit.distanceTo(bend) > TAIL_RADIUS) pieces[male.face]!.push(gold(rod(exit, bend, TAIL_RADIUS)));
      }
    }
    this.addLayer("connectors", pieces);
  }
}

/** Half a connector between its back and its mating face, magnets and contacts flush in the face */
function housing(c: PogoConnector, rim: readonly Vec2[], color: string, back: number, face: number, pins: readonly Vec2[]): Piece[] {
  const { pos: [x, y], dir } = c.female;
  const out = Math.sign(face - back);
  const inlay = (at: Vec2, radius: number, paint: string): Piece =>
    ({ paint: "metal", color: paint, geometry: CYLINDER, at: disc(at, radius, face - out * INSET_DEPTH, face + (out * LIFT) / 2) });
  return [
    { paint: "housing", color, geometry: slab(rim, Math.min(back, face), Math.max(back, face)) },
    ...[-c.magnetOffset, c.magnetOffset].map((d) => inlay([x + dir[0] * d, y + dir[1] * d], c.magnetDiameter / 2, MAGNET_COLOR)),
    ...pins.map((pin) => inlay(pin, CONTACT_RADIUS, GOLD_COLOR)),
  ];
}
