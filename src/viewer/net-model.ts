import * as THREE from "three";
import { ConvexGeometry } from "three/examples/jsm/geometries/ConvexGeometry.js";
import { cableSizes, TILE_THICK, wireShape } from "../threading/cable-geometry.js";
import { applyPose, foldPoses, type Pose } from "../geometry/fold-pose.js";
import { bodyOutline, padOutline, stadium } from "../fabrication/net-outlines.js";
import type { NetScene } from "../design/net-scene.js";
import { printedTiles } from "../fabrication/printed-tile.js";
import type { Housing, PogoConnector, RoutedComponent, RouteResult, Tile, Vec2, Vec3 } from "../schema/route-result.js";
import { cableMesh } from "./net-cable-mesh.js";
import {
  BODY_COLOR, CELL_COLOR, CLOTH_COLOR, FEMALE_COLOR, GOLD_COLOR, HINGE_COLOR, HOLE_COLOR, HOUSING_COLOR, MAGNET_COLOR, netColor,
  PAD_COLOR, TILE_COLOR,
} from "./net-shapes.js";
import { buildModel, partMatrix, partModel } from "./part-models.js";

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
const CORE_COLOR = "#c7905a";
const SOLDER_COLOR = "#c4c8ce";
const EDGE_COLOR = "#8f98a6";

function matte(color: string, roughness: number): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness, side: THREE.DoubleSide });
}

function metal(color: string): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.35, metalness: 0.6 });
}

function clear(color: string, opacity: number): THREE.MeshStandardMaterial {
  const material = matte(color, 0.6);
  material.transparent = true;
  material.opacity = opacity;
  material.depthWrite = false;
  return material;
}

/** Tiles are see-through where there is wiring to be seen */
function buildMaterials(solid: boolean) {
  const cloth = solid ? matte(CLOTH_COLOR, 0.9) : clear(CLOTH_COLOR, 0.2);
  cloth.polygonOffset = true;
  cloth.polygonOffsetFactor = 4;
  cloth.polygonOffsetUnits = 4;
  return {
    cloth,
    tile: solid ? matte(TILE_COLOR, 0.6) : clear(TILE_COLOR, 0.28),
    edge: new THREE.LineBasicMaterial({ color: EDGE_COLOR, transparent: true, opacity: 0.6 }),
    hinge: new THREE.LineBasicMaterial({ color: HINGE_COLOR }),
    rim: matte(HOLE_COLOR, 0.8),
    riser: clear(TILE_COLOR, 0.55),
    body: matte(BODY_COLOR, 0.6),
    pad: matte(PAD_COLOR, 0.5),
    cell: metal(CELL_COLOR),
    male: matte(HOUSING_COLOR, 0.7),
    female: matte(FEMALE_COLOR, 0.7),
    gold: metal(GOLD_COLOR),
    magnet: metal(MAGNET_COLOR),
    core: metal(CORE_COLOR),
    solder: metal(SOLDER_COLOR),
  };
}

function toMatrix({ rotation: r, offset: o }: Pose): THREE.Matrix4 {
  return new THREE.Matrix4().set(
    r[0][0], r[0][1], r[0][2], o[0],
    r[1][0], r[1][1], r[1][2], o[1],
    r[2][0], r[2][1], r[2][2], o[2],
    0, 0, 0, 1,
  );
}

function toShape(outline: readonly Vec2[]): THREE.Shape {
  return new THREE.Shape(outline.map(([x, y]) => new THREE.Vector2(x, y)));
}

/** An outline extruded between two heights */
function slab(shape: THREE.Shape, from: number, to: number): THREE.BufferGeometry {
  const depth = Math.abs(to - from);
  return new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 12 }).translate(0, 0, Math.min(from, to));
}

function disc([x, y]: Vec2, radius: number, from: number, to: number): THREE.BufferGeometry {
  return new THREE.CylinderGeometry(radius, radius, Math.abs(to - from), 32).rotateX(Math.PI / 2).translate(x, y, (from + to) / 2);
}

function rod(from: THREE.Vector3, to: THREE.Vector3, radius: number): THREE.BufferGeometry {
  const along = to.clone().sub(from);
  const turn = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), along.clone().normalize());
  const middle = from.clone().add(to).multiplyScalar(0.5);
  return new THREE.CylinderGeometry(radius, radius, along.length(), 32).applyQuaternion(turn).translate(middle.x, middle.y, middle.z);
}

/** A scene as three.js objects: one group per tile, posed by setFold(). Build a new one when the scene changes. */
export class NetModel {
  readonly group = new THREE.Group();
  private readonly tiles: THREE.Group[];
  private readonly layers: Record<keyof ModelLayers, THREE.Object3D[]> = { cables: [], parts: [], connectors: [] };
  private readonly materials: ReturnType<typeof buildMaterials>;
  private readonly netMaterials = new Map<string, THREE.Material>();
  private readonly fabModels = new Map<string, THREE.Group>();

  private readonly base: number;
  private readonly basePose: THREE.Matrix4;

  /** `base` is the tile that stays in its folded place while the others move */
  constructor(private readonly scene: NetScene, { cables = true, base = 0 } = {}) {
    this.base = base;
    this.basePose = scene.faces[base] ? toMatrix(scene.faces[base]) : new THREE.Matrix4();
    this.materials = buildMaterials(scene.components.length === 0 && !scene.result);
    this.tiles = scene.faces.map(() => {
      const group = new THREE.Group();
      group.matrixAutoUpdate = false;
      return group;
    });
    this.group.add(...this.tiles);
    const drilled = this.drillings(scene.result);
    const plates = printedTiles(scene);
    scene.faces.forEach((tile, i) => this.addTile(tile, plates[i]!, drilled[i]!));
    for (const part of scene.components) this.addPart(part);
    if (scene.result) {
      if (cables) this.addCables(scene.result);
      this.addConnectors(scene.result);
    }
    this.setFold(1);
  }

  /** The group that moves with a tile, in flat-net coordinates with z up from its inner side */
  tile(index: number): THREE.Group {
    return this.tiles[index]!;
  }

  setFold(t: number): void {
    this.poses(t).forEach((pose, i) => {
      this.tiles[i]!.matrix.copy(pose);
      this.tiles[i]!.matrixWorldNeedsUpdate = true;
    });
  }

  setLayers(layers: Partial<ModelLayers>): void {
    for (const [key, visible] of Object.entries(layers) as [keyof ModelLayers, boolean][]) {
      for (const object of this.layers[key]) object.visible = visible;
    }
  }

  /** Every tile corner at fold fraction t, to frame the view with */
  corners(t: number): THREE.Vector3[] {
    const poses = this.poses(t);
    return this.scene.faces.flatMap((f, i) => f.flat.map(([x, y]) => new THREE.Vector3(x, y, 0).applyMatrix4(poses[i]!)));
  }

  private poses(t: number): THREE.Matrix4[] {
    const poses = foldPoses(this.scene.faces, t).map(toMatrix);
    if (poses.length === 0) return poses;
    const back = this.basePose.clone().multiply(poses[this.base]!.clone().invert());
    return poses.map((pose) => back.clone().multiply(pose));
  }

  netMaterial(net: string): THREE.Material {
    let material = this.netMaterials.get(net);
    if (!material) {
      material = new THREE.MeshStandardMaterial({ color: netColor(this.scene.colors, net), roughness: 0.45 });
      this.netMaterials.set(net, material);
    }
    return material;
  }

  get cableMaterials(): { core: THREE.Material; solder: THREE.Material } {
    return this.materials;
  }

  dispose(): void {
    this.group.removeFromParent();
    this.group.traverse((object) => {
      const { geometry, material } = object as THREE.Mesh;
      geometry?.dispose();
      (material as THREE.Material | undefined)?.dispose();
    });
    for (const material of [...Object.values(this.materials), ...this.netMaterials.values()]) material.dispose();
  }

  private put(face: number, layer: keyof ModelLayers, object: THREE.Object3D): void {
    this.tiles[face]!.add(object);
    this.layers[layer].push(object);
  }

  /** Per tile, the holes for cables and for solder tails */
  private drillings(result: RouteResult | null): { pos: Vec2; radius: number }[][] {
    const out: { pos: Vec2; radius: number }[][] = this.scene.faces.map(() => []);
    if (!result) return out;
    const { holeRadius } = cableSizes(result.params);
    for (const hole of result.holes) if (hole.through) out[hole.face]!.push({ pos: hole.pos, radius: holeRadius });
    for (const c of result.pogoConnectors) {
      if (!c.used) continue;
      for (const id of c.pairs) {
        const { pin, pad } = result.pogoPairs[id]!;
        for (const at of [pin, pad]) out[at.face]!.push({ pos: at.pos, radius: TAIL_RADIUS + 0.1 });
      }
    }
    return out;
  }

  private addTile(tile: Tile, plate: readonly Vec2[], drilled: readonly { pos: Vec2; radius: number }[]): void {
    const group = this.tiles[tile.id]!;
    group.add(new THREE.Mesh(new THREE.ShapeGeometry(toShape(tile.flat)), this.materials.cloth));
    const shape = toShape(plate);
    for (const { pos: [x, y], radius } of drilled) {
      shape.holes.push(new THREE.Path().absarc(x, y, radius, 0, 2 * Math.PI, true));
      for (const z of [-LIFT, TILE_THICK + LIFT]) {
        group.add(new THREE.Mesh(new THREE.RingGeometry(radius, radius + RIM, 24).translate(x, y, z), this.materials.rim));
      }
    }
    const solid = new THREE.Mesh(slab(shape, 0, TILE_THICK), this.materials.tile);
    solid.name = "tile";
    group.add(solid, new THREE.LineSegments(new THREE.EdgesGeometry(solid.geometry, 40), this.materials.edge));
    tile.sides.forEach((side, k) => {
      if (side.kind !== "hinge") return;
      const [a, b] = [tile.flat[k]!, tile.flat[(k + 1) % tile.flat.length]!];
      const ends = [new THREE.Vector3(a[0], a[1], 0), new THREE.Vector3(b[0], b[1], 0)];
      group.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(ends), this.materials.hinge));
    });
  }

  private addCables(result: RouteResult): void {
    const { wireRadius } = cableSizes(result.params);
    const laid: Vec3[][][] = this.scene.faces.map(() => []);
    for (const { net, cables } of result.threading) for (const cable of cables) {
      const face = cable.steps[0]?.at.face;
      if (face === undefined) continue;
      const wire = wireShape(cable, laid[face]!, wireRadius);
      laid[face]!.push(wire.path);
      this.put(face, "cables", cableMesh(wire, wireRadius, this.netMaterial(net), this.materials));
    }
  }

  private addPart(part: RoutedComponent): void {
    const group = new THREE.Group();
    group.name = "part";
    const top = TILE_THICK + LIFT;
    for (const pad of part.pads) {
      const geometry = pad.round
        ? disc(pad.pos, pad.size[0] / 2, TILE_THICK, top)
        : slab(toShape(padOutline(part, pad)), TILE_THICK, top);
      group.add(new THREE.Mesh(geometry, this.materials.pad));
    }
    const body = this.partBody(part, top);
    body.name = "body";
    group.add(body);
    if (part.cell) {
      const seat = top + (partModel(part.footprint) ? 0 : BODY_HEIGHT) + LIFT;
      group.add(new THREE.Mesh(disc(part.cell.pos, part.cell.radius, seat, seat + CELL_HEIGHT), this.materials.cell));
    }
    this.put(part.face, "parts", group);
  }

  private partBody(part: RoutedComponent, top: number): THREE.Object3D {
    const model = partModel(part.footprint);
    if (!model) return new THREE.Mesh(slab(toShape(bodyOutline(part)), top, top + BODY_HEIGHT), this.materials.body);
    let first = this.fabModels.get(part.footprint);
    if (!first) this.fabModels.set(part.footprint, (first = buildModel(model)));
    // clones share geometry and materials
    const placed = new THREE.Group().add(first.clone());
    placed.applyMatrix4(partMatrix(part.pos, part.axis, top));
    return placed;
  }

  /** A housing between its back and its mating face, magnets and contacts flush in the face */
  private housing(c: PogoConnector, h: Housing, size: Vec2, back: number, face: number, pins: readonly Vec2[], material: THREE.Material): THREE.Group {
    const group = new THREE.Group();
    group.add(new THREE.Mesh(slab(toShape(stadium(h.pos, h.dir, size[0], size[1])), back, face), material));
    const out = Math.sign(face - back);
    const inlay = (at: Vec2, radius: number, paint: THREE.Material): void =>
      void group.add(new THREE.Mesh(disc(at, radius, face - out * INSET_DEPTH, face + (out * LIFT) / 2), paint));
    for (const end of [-1, 1]) {
      inlay([h.pos[0] + h.dir[0] * c.magnetOffset * end, h.pos[1] + h.dir[1] * c.magnetOffset * end], c.magnetDiameter / 2, this.materials.magnet);
    }
    for (const pin of pins) inlay(pin, CONTACT_RADIUS, this.materials.gold);
    return group;
  }

  /** Female under its tile, on a spacer where the joint needs one; male on a riser on the other tile, face to face */
  private addConnectors(result: RouteResult): void {
    for (const c of result.pogoConnectors) {
      if (!c.used) continue;
      const pairs = c.pairs.map((id) => result.pogoPairs[id]!);
      const pins = pairs.map((p) => p.pad.pos);
      const femaleSize: Vec2 = [c.femaleLength, c.femaleWidth];
      // clear of the tile's inner side, which would flicker through
      const seat = Math.min(-LIFT, c.femaleHeight - c.standoff);
      const tail = (at: Vec2, from: number): THREE.Mesh => new THREE.Mesh(disc(at, TAIL_RADIUS, from, TILE_THICK + TAIL_PROUD), this.materials.gold);

      const female = this.housing(c, c.female, femaleSize, seat, -c.standoff, pins, this.materials.female);
      female.name = `female-${c.id}`;
      if (seat < -2 * LIFT) female.add(new THREE.Mesh(slab(toShape(stadium(c.female.pos, c.female.dir, ...femaleSize)), seat + LIFT, -LIFT), this.materials.riser));
      this.put(c.female.face, "connectors", female);

      // the male half is laid out in the female's tile frame, where the two mate, then carried by its own tile
      const toMale = toMatrix(this.scene.faces[c.male.face]!).invert().multiply(toMatrix(this.scene.faces[c.female.face]!));
      const back = -c.standoff - c.maleHeight;
      // a hair small, so that a side lying on the tile does not flicker through it
      const maleSize: Vec2 = [c.length - 2 * LIFT, c.width - 2 * LIFT];
      const male = this.housing(c, c.female, maleSize, back, -c.standoff, pins, this.materials.male);
      male.name = `male-${c.id}`;
      male.matrixAutoUpdate = false;
      male.matrix.copy(toMale);
      this.put(c.male.face, "connectors", male);

      // nothing to fill when the housing stands square on the tile
      if (Math.abs(toMale.elements[10]!) > SQUARE) {
        const rim = stadium(c.female.pos, c.female.dir, ...maleSize).map((p) => new THREE.Vector3(p[0], p[1], back - LIFT).applyMatrix4(toMale));
        const foot = rim.map((v) => new THREE.Vector3(v.x, v.y, -LIFT));
        const riser = new THREE.Mesh(new ConvexGeometry([...rim, ...foot]), this.materials.riser);
        riser.name = `riser-${c.id}`;
        this.put(c.male.face, "connectors", riser);
      }
      for (const { id, pin, pad, riser } of pairs) {
        const pinTail = tail(pin.pos, -riser);
        const exit = new THREE.Vector3(pad.pos[0], pad.pos[1], back).applyMatrix4(toMale);
        const bend = new THREE.Vector3(pin.pos[0], pin.pos[1], -riser);
        // where the housing would cover the hole, it lies further out and the wire bends over to it
        if (exit.distanceTo(bend) > TAIL_RADIUS) pinTail.add(new THREE.Mesh(rod(exit, bend, TAIL_RADIUS), this.materials.gold));
        for (const [face, mesh] of [[c.male.face, pinTail], [c.female.face, tail(pad.pos, seat)]] as const) {
          mesh.name = `tail-${id}`;
          this.put(face, "connectors", mesh);
        }
      }
    }
  }
}
