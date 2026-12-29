import type { PolyMesh } from "../../schema/design.js";
import type { Vec3 } from "../../schema/route-result.js";
import { type Affine, compose, IDENTITY, MeshBuilder } from "./affine.js";
import { unzip } from "./unzip.js";

/** One use of an object: a build item or a component */
interface Placement {
  objectId: string;
  /** Model file the object is in, when not this one */
  path?: string;
  transform: Affine;
}

interface ModelObject {
  type: string;
  vertices: Vec3[];
  faces: number[][];
  components: Placement[];
}

interface ModelFile {
  unit: string;
  objects: Map<string, ModelObject>;
  items: Placement[];
}

const UNIT_MM: Readonly<Record<string, number>> = {
  micron: 0.001, millimeter: 1, centimeter: 10, inch: 25.4, foot: 304.8, meter: 1000,
};

const DEFAULT_ROOT = "3D/3dmodel.model";
const RELATIONSHIPS = "_rels/.rels";
/** The other types are supports and slicer modifiers */
const SOLID_TYPES = ["model", "surface"];

export async function parse3mf(bytes: Uint8Array): Promise<PolyMesh> {
  const files = await unzip(bytes, (name) => name === RELATIONSHIPS || name.endsWith(".model"));
  const models = new Map<string, ModelFile>();
  const modelAt = (path: string): ModelFile => {
    const file = files.get(path);
    if (!file) throw new Error(`there is no ${path} in the package`);
    const model = models.get(path) ?? readModel(new TextDecoder().decode(file));
    models.set(path, model);
    return model;
  };

  const rootPath = rootModelPath(files.get(RELATIONSHIPS));
  const root = modelAt(rootPath);
  if (root.items.length === 0) throw new Error("its build plate is empty");
  const unit = UNIT_MM[root.unit];
  if (unit === undefined) throw new Error(`unknown unit "${root.unit}"`);

  const out = new MeshBuilder();
  const place = (at: Placement, parentPath: string, parent: Affine): void => {
    const path = at.path ?? parentPath;
    const object = modelAt(path).objects.get(at.objectId);
    if (!object) throw new Error(`there is no object ${at.objectId} in ${path}`);
    if (!SOLID_TYPES.includes(object.type)) return;
    const transform = compose(parent, at.transform);
    out.addFaces(object.faces, out.addVertices(object.vertices, transform), transform);
    for (const component of object.components) place(component, path, transform);
  };
  for (const item of root.items) place(item, rootPath, [unit, 0, 0, 0, unit, 0, 0, 0, unit, 0, 0, 0]);
  return out.mesh();
}

function rootModelPath(relationships: Uint8Array | undefined): string {
  if (!relationships) return DEFAULT_ROOT;
  for (const { name, attributes } of openTags(new TextDecoder().decode(relationships))) {
    if (name === "Relationship" && attributes.Type?.endsWith("/3dmodel")) return partName(attributes.Target ?? DEFAULT_ROOT);
  }
  return DEFAULT_ROOT;
}

const partName = (path: string): string => path.replace(/^\//, "");

function readModel(xml: string): ModelFile {
  const model: ModelFile = { unit: "millimeter", objects: new Map(), items: [] };
  let object: ModelObject | undefined;
  for (const { name, attributes: a } of openTags(xml)) {
    if (name === "model") model.unit = a.unit ?? model.unit;
    else if (name === "object") {
      object = { type: a.type ?? "model", vertices: [], faces: [], components: [] };
      model.objects.set(a.id ?? "", object);
    } else if (name === "vertex") object?.vertices.push([Number(a.x), Number(a.y), Number(a.z)]);
    else if (name === "triangle") object?.faces.push([Number(a.v1), Number(a.v2), Number(a.v3)]);
    else if (name === "component") object?.components.push(readPlacement(a));
    else if (name === "item") model.items.push(readPlacement(a));
  }
  return model;
}

function readPlacement(a: Readonly<Record<string, string>>): Placement {
  const transform = a.transform?.trim().split(/\s+/).map(Number) ?? IDENTITY;
  if (transform.length !== IDENTITY.length || !transform.every(Number.isFinite)) {
    throw new Error(`object ${a.objectid} has a bad transform "${a.transform}"`);
  }
  return { objectId: a.objectid ?? "", ...(a.path ? { path: partName(a.path) } : {}), transform };
}

/** Opening tags in order, names without their namespace prefix */
function* openTags(xml: string): Generator<{ name: string; attributes: Record<string, string> }> {
  const tag = /<!--[\s\S]*?-->|<(?:[\w.-]+:)?([\w.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*\/?>/g;
  for (const [, name, text] of xml.matchAll(tag)) {
    if (name === undefined) continue;
    const attributes: Record<string, string> = {};
    for (const [, key, double, single] of text!.matchAll(/(?:[\w.-]+:)?([\w.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
      attributes[key!] = double ?? single ?? "";
    }
    yield { name, attributes };
  }
}
