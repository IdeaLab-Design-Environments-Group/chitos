/** three.js without a GPU: vi.mock("three", threeStub) and OrbitControls likewise. */
import { vi } from "vitest";
import { MockElement } from "./mock-dom.js";

export const gpu = { renderers: 0, draws: 0, disposed: 0, fail: false, lastScene: null as unknown };

export function resetGpu(): void {
  Object.assign(gpu, { renderers: 0, draws: 0, disposed: 0, fail: false, lastScene: null });
}

export async function threeStub(original: () => Promise<any>): Promise<any> {
  class WebGLRenderer {
    domElement = new MockElement("canvas");
    constructor() {
      if (gpu.fail) throw new Error("no WebGL");
      gpu.renderers++;
    }
    setPixelRatio = vi.fn();
    setSize = vi.fn();
    setClearColor = vi.fn();
    forceContextLoss = vi.fn();
    render(scene: { updateMatrixWorld(): void }) {
      gpu.draws++;
      gpu.lastScene = scene;
      // as the real renderer does
      scene.updateMatrixWorld();
    }
    dispose() { gpu.disposed++; }
  }
  return { ...(await original()), WebGLRenderer };
}

export class OrbitControls {
  static last: OrbitControls | null = null;
  target: any;
  enableDamping = false;
  screenSpacePanning = false;
  zoomToCursor = false;
  private readonly listeners = new Map<string, () => void>();
  constructor(readonly camera: any, readonly domElement: unknown) {
    this.target = camera.position.clone();
    OrbitControls.last = this;
  }
  addEventListener(type: string, f: () => void) { this.listeners.set(type, f); }
  fire(type: string) { this.listeners.get(type)?.(); }
  update = vi.fn();
  dispose = vi.fn();
}
