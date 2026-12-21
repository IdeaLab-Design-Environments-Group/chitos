import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { el } from "./dom.js";

const BACKGROUND = 0xf4f4f6;
/** From above and to the side, as the fold simulation first shows a model */
const VIEW_DIRECTION = new THREE.Vector3(0.75, -1, 0.75).normalize();
const FIELD_OF_VIEW = 40;
/** A tab that was away must not jump ahead */
const LONGEST_STEP = 0.1;

/** A three.js viewport that draws only while it is on screen and something changed */
export class NetStage {
  readonly element = el("div", "net-stage");
  /** Holds the model. Turned over, so that a net folding down from its first tile stands on that tile. */
  readonly content = new THREE.Group();
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(FIELD_OF_VIEW, 1, 1, 5000);
  private readonly controls: OrbitControls;
  private readonly resizer = new ResizeObserver(() => this.resize());
  private renderer: THREE.WebGLRenderer | null = null;
  private failed = false;
  private shown = false;
  private request: number | null = null;
  private last: number | null = null;
  private sphere = new THREE.Sphere(new THREE.Vector3(), 50);
  /** Off once the user has moved the camera, on again after a double click */
  private following = true;

  /** `onFrame` runs before each drawing with the seconds since the last one; true asks for another frame */
  constructor(private readonly onFrame: (seconds: number) => boolean) {
    this.scene.background = new THREE.Color(BACKGROUND);
    this.content.rotation.x = Math.PI;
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
    this.controls.addEventListener("start", () => (this.following = false));
    this.controls.addEventListener("change", () => this.invalidate());
    this.element.addEventListener("dblclick", () => {
      this.following = true;
      this.aim();
    });
    this.resizer.observe(this.element);
  }

  /** Something changed: draw again */
  invalidate(): void {
    if (this.request === null && this.shown && this.renderer) this.request = requestAnimationFrame(this.draw);
  }

  /** Keep this sphere, in the content's coordinates, in view until the user takes the camera */
  fit(sphere: THREE.Sphere): void {
    this.sphere = sphere;
    if (this.following) this.aim();
  }

  dispose(): void {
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

  private aim(): void {
    this.content.updateMatrixWorld();
    const centre = this.sphere.center.clone().applyMatrix4(this.content.matrixWorld);
    const half = THREE.MathUtils.degToRad(FIELD_OF_VIEW / 2);
    // the narrower of the two view angles has to hold the sphere
    const narrow = Math.atan(Math.tan(half) * Math.min(1, this.camera.aspect));
    this.camera.position.copy(centre).addScaledVector(VIEW_DIRECTION, this.sphere.radius / Math.sin(narrow));
    this.controls.target.copy(centre);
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
    const again = this.onFrame(seconds);
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
    if (again) this.invalidate();
    if (this.request === null) this.last = null;
  };
}
