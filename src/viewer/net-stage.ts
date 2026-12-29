import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { NetScene } from "../design/net-scene.js";
import type { PatternTile } from "../schema/design.js";
import type { Vec3 } from "../schema/route-result.js";
import { el } from "../ui/dom.js";
import { prefersReducedMotion } from "./net-controls.js";
import { disposeMaterials, makeMaterials, NetModel } from "./net-model.js";
import { loadPartModels } from "./part-models.js";
import { baseOf, stanceOf } from "./solid-stance.js";
import { ViewCube } from "./view-cube.js";

const BACKGROUND = 0xf4f4f6;
const FIELD_OF_VIEW = 35;
const MARGIN = 0.12;
/** A tab that was away must not jump ahead */
const LONGEST_STEP = 0.1;
/** Seconds a click on the view cube takes to turn the camera */
const SWING = 0.45;
/** Radians. Straight from above or below, up on the screen would be undefined */
const POLE = 1e-3;

/** A direction towards the viewer: `yaw` about z from the front, `polar` from straight above, in radians */
interface Angles {
  yaw: number;
  polar: number;
}

const anglesOf = ({ x, y, z }: THREE.Vector3): Angles => ({ yaw: Math.atan2(x, -y), polar: Math.atan2(Math.hypot(x, y), z) });
const directionOf = ({ yaw, polar }: Angles): THREE.Vector3 =>
  new THREE.Vector3(Math.sin(yaw) * Math.sin(polar), -Math.cos(yaw) * Math.sin(polar), Math.cos(polar));
const offPole = (polar: number): number => THREE.MathUtils.clamp(polar, POLE, Math.PI - POLE);

export interface StageOptions {
  /** Before each drawing, with the seconds since the last one; true asks for another frame */
  onFrame(seconds: number): boolean;
  /** The model was made again: on a new scene, and once more when the 3D models of its parts have arrived */
  onModel(model: NetModel | null): void;
  cables?: boolean;
  viewCube?: boolean;
}

/** A net in a three.js viewport that draws only while it is on screen and something changed */
export class NetStage {
  readonly element = el("div", "net-stage");
  private readonly content = new THREE.Group();
  private readonly materials = makeMaterials();
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(FIELD_OF_VIEW, 1, 0.5, 5000);
  private readonly controls: OrbitControls;
  private readonly resizer = new ResizeObserver(() => this.resize());
  private renderer: THREE.WebGLRenderer | null = null;
  private failed = false;
  private shown = false;
  private request: number | null = null;
  private last: number | null = null;
  private net: NetScene | null = null;
  private model: NetModel | null = null;
  /** Kept in view until the user takes the camera */
  private points: readonly THREE.Vector3[] = [];
  /** From where the content is seen at first */
  private home = new THREE.Vector3();
  /** From where the view cube looks instead */
  private chosen: THREE.Vector3 | null = null;
  private swing: { from: Angles; to: Angles; done: number; then: () => void } | null = null;
  private readonly cube: ViewCube | null;
  /** Off once the user has moved the camera, on again after a double click */
  private following = true;

  constructor(private readonly options: StageOptions) {
    this.scene.background = new THREE.Color(BACKGROUND);
    const key = new THREE.DirectionalLight(0xffffff, 1.6);
    key.position.set(1, -1, 2);
    const fill = new THREE.DirectionalLight(0xffffff, 0.7);
    fill.position.set(-1, 1, 0.5);
    this.scene.add(this.content, new THREE.AmbientLight(0xffffff, 1.3), key, fill);

    this.camera.up.set(0, 0, 1);
    this.controls = new OrbitControls(this.camera, this.element);
    this.controls.enableDamping = true;
    this.controls.zoomToCursor = true;
    this.controls.screenSpacePanning = true;
    this.controls.addEventListener("start", () => {
      this.following = false;
      this.swing = null;
    });
    this.controls.addEventListener("change", () => this.invalidate());
    this.element.addEventListener("dblclick", () => this.goHome());
    this.cube = options.viewCube ? new ViewCube({
      look: ([x, y, z]) => {
        const { yaw, polar } = anglesOf(new THREE.Vector3(x, y, z));
        // from above and below as if from the front, so that the labels are upright
        this.swingTo({ yaw: x === 0 && y === 0 ? 0 : yaw, polar: offPole(polar) });
      },
      orbit: (right, down) => {
        this.swing = null;
        const { yaw, polar } = anglesOf(this.direction());
        this.look(directionOf({ yaw: yaw - right, polar: offPole(polar - down) }));
      },
      home: () => this.swingTo(anglesOf(this.home), () => this.goHome()),
    }) : null;
    if (this.cube) this.element.append(this.cube.element);
    this.resizer.observe(this.element);
  }

  /** Something changed: draw again */
  invalidate(): void {
    if (this.request === null && this.shown && this.renderer) this.request = requestAnimationFrame(this.draw);
  }

  /** `pattern` tells which way up the solid stands */
  setScene(scene: NetScene | null, pattern: readonly PatternTile[] | null): void {
    this.net = scene;
    this.build(pattern);
    if (!scene) return;
    void loadPartModels(scene.components.map((c) => c.footprint)).then((arrived) => {
      if (arrived && this.net === scene) this.build(pattern);
    });
  }

  private build(pattern: readonly PatternTile[] | null): void {
    this.model?.dispose();
    this.model = null;
    if (this.net) {
      const stance = stanceOf(pattern);
      this.model = new NetModel(this.net, this.materials, baseOf(this.net.faces, stance), this.options.cables);
      this.content.add(this.model.group);
      this.content.quaternion.copy(stance.turn);
      this.home = stance.from;
      this.points = this.net.faces.flatMap((f) => f.folded.map((p) => new THREE.Vector3(...p)));
      if (this.following) this.aim();
    }
    this.options.onModel(this.model);
    this.invalidate();
  }

  dispose(): void {
    this.setScene(null, null);
    disposeMaterials(this.materials);
    this.shown = false;
    if (this.request !== null) cancelAnimationFrame(this.request);
    this.request = null;
    this.resizer.disconnect();
    this.controls.dispose();
    this.renderer?.dispose();
    this.renderer?.forceContextLoss();
    this.renderer?.domElement.remove();
    this.renderer = null;
  }

  private goHome(): void {
    this.swing = null;
    this.chosen = null;
    this.following = true;
    this.aim();
  }

  private direction(): THREE.Vector3 {
    return this.camera.position.clone().sub(this.controls.target).normalize();
  }

  /** Looks from a direction: at the whole content, or at what the user has moved the camera to */
  private look(from: THREE.Vector3): void {
    this.chosen = from;
    if (this.following) {
      this.aim();
      return;
    }
    const { target } = this.controls;
    const distance = this.camera.position.distanceTo(target);
    this.camera.position.copy(target).addScaledVector(from, distance);
    this.controls.update();
    this.invalidate();
  }

  private swingTo(to: Angles, then: () => void = () => {}): void {
    const from = anglesOf(this.direction());
    // the short way round
    const yaw = from.yaw + THREE.MathUtils.euclideanModulo(to.yaw - from.yaw + Math.PI, 2 * Math.PI) - Math.PI;
    this.swing = { from, to: { yaw, polar: to.polar }, done: prefersReducedMotion() ? 1 : 0, then };
    this.invalidate();
  }

  /** Whether the camera is still turning */
  private turn(seconds: number): boolean {
    const { swing } = this;
    if (!swing) return false;
    swing.done = Math.min(1, swing.done + seconds / SWING);
    const t = THREE.MathUtils.smoothstep(swing.done, 0, 1);
    this.look(directionOf({ yaw: THREE.MathUtils.lerp(swing.from.yaw, swing.to.yaw, t), polar: THREE.MathUtils.lerp(swing.from.polar, swing.to.polar, t) }));
    if (swing.done < 1) return true;
    this.swing = null;
    swing.then();
    return false;
  }

  private showCube(): void {
    const [right, up, back] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    this.camera.updateMatrixWorld();
    this.camera.matrixWorld.extractBasis(right, up, back);
    this.cube?.show(right.toArray() as Vec3, up.toArray() as Vec3, back.toArray() as Vec3);
  }

  private aim(): void {
    if (this.points.length === 0) return;
    const from = this.chosen ?? this.home;
    this.content.updateMatrixWorld();
    const right = new THREE.Vector3().crossVectors(this.camera.up, from).normalize();
    const up = new THREE.Vector3().crossVectors(from, right);
    const tangent = Math.tan(THREE.MathUtils.degToRad(FIELD_OF_VIEW / 2)) / (1 + MARGIN);
    const seen = this.points.map((p) => p.clone().applyMatrix4(this.content.matrixWorld));
    const nearness = seen.map((p) => p.dot(from));
    // along one screen axis: the middle, and how near the camera may come before a point leaves the picture
    const frame = (axis: THREE.Vector3, slope: number): { middle: number; near: number } => {
      const high = Math.max(...seen.map((p, i) => p.dot(axis) + slope * nearness[i]!));
      const low = Math.max(...seen.map((p, i) => slope * nearness[i]! - p.dot(axis)));
      return { middle: (high - low) / 2, near: (high + low) / (2 * slope) };
    };
    const [across, upward] = [frame(right, tangent * this.camera.aspect), frame(up, tangent)];
    const depth = (Math.min(...nearness) + Math.max(...nearness)) / 2;
    const target = new THREE.Vector3()
      .addScaledVector(right, across.middle)
      .addScaledVector(up, upward.middle)
      .addScaledVector(from, depth);
    this.controls.target.copy(target);
    this.camera.position.copy(target).addScaledVector(from, Math.max(across.near, upward.near) - depth);
    this.controls.update();
    this.invalidate();
  }

  private resize(): void {
    const [w, h] = [this.element.clientWidth, this.element.clientHeight];
    this.shown = w > 0 && h > 0;
    if (!this.shown) return;
    this.start();
    this.renderer?.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    if (this.following) this.aim();
    this.invalidate();
  }

  /** The renderer is made when first needed: a page that is never opened costs no WebGL context */
  private start(): void {
    if (this.renderer || this.failed) return;
    try {
      this.renderer = new THREE.WebGLRenderer({ antialias: true });
    } catch (error) {
      this.failed = true;
      const note = el("p", "net-note");
      note.textContent = `The 3D view is not available in this browser (${(error as Error).message}).`;
      this.element.append(note);
      return;
    }
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    this.element.append(this.renderer.domElement);
  }

  private readonly draw = (now: number): void => {
    this.request = null;
    if (!this.shown || !this.renderer) return;
    const seconds = this.last === null ? 0 : Math.min(LONGEST_STEP, (now - this.last) / 1000);
    this.last = now;
    const turning = this.turn(seconds);
    const again = this.options.onFrame(seconds) || turning;
    this.controls.update();
    this.showCube();
    this.renderer.render(this.scene, this.camera);
    if (again) this.invalidate();
    if (this.request === null) this.last = null;
  };
}
