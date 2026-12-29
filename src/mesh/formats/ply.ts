import type { PolyMesh } from "../../schema/design.js";
import type { Vec3 } from "../../schema/route-result.js";

type NumberType = "Int8" | "Uint8" | "Int16" | "Uint16" | "Int32" | "Uint32" | "Float32" | "Float64";
type ReadNumber = (type: NumberType) => number;

interface Property {
  name: string;
  type: NumberType;
  /** Set on a list: the type of its length */
  countType?: NumberType;
}

interface Element {
  name: string;
  count: number;
  properties: Property[];
}

const TYPES: Readonly<Record<string, NumberType>> = {
  char: "Int8", int8: "Int8", uchar: "Uint8", uint8: "Uint8",
  short: "Int16", int16: "Int16", ushort: "Uint16", uint16: "Uint16",
  int: "Int32", int32: "Int32", uint: "Uint32", uint32: "Uint32",
  float: "Float32", float32: "Float32", double: "Float64", float64: "Float64",
};

const BYTES: Readonly<Record<NumberType, number>> = { Int8: 1, Uint8: 1, Int16: 2, Uint16: 2, Int32: 4, Uint32: 4, Float32: 4, Float64: 8 };

const ENDS_EARLY = "it ends early";

export function parsePly(bytes: Uint8Array): PolyMesh {
  const { format, elements, bodyStart } = readHeader(bytes);
  const next = format === "ascii" ? textReader(bytes.subarray(bodyStart)) : binaryReader(bytes, bodyStart, format === "binary_little_endian");
  const vertices: Vec3[] = [];
  const faces: number[][] = [];
  for (const element of elements) {
    for (let i = 0; i < element.count; i++) {
      const row = readRow(element, next);
      if (element.name === "vertex") vertices.push([row.x as number, row.y as number, row.z as number]);
      else if (element.name === "face") faces.push((row.vertex_indices ?? row.vertex_index ?? []) as number[]);
    }
  }
  return { vertices, faces };
}

function readHeader(bytes: Uint8Array): { format: string; elements: Element[]; bodyStart: number } {
  const text = new TextDecoder("latin1").decode(bytes.subarray(0, 1 << 16));
  const header = /^ply\s[\s\S]*?\bend_header[ \t]*(?:\r\n|\n|\r)/.exec(text)?.[0];
  if (!header) throw new Error("there is no PLY header");
  const elements: Element[] = [];
  let format = "";
  for (const line of header.split(/[\r\n]+/)) {
    const [key, ...args] = line.trim().split(/\s+/);
    if (key === "format") format = args[0]!;
    else if (key === "element") elements.push({ name: args[0]!, count: Number(args[1]), properties: [] });
    else if (key === "property") elements.at(-1)?.properties.push(readProperty(args));
  }
  if (!["ascii", "binary_little_endian", "binary_big_endian"].includes(format)) throw new Error(`unknown PLY format "${format}"`);
  return { format, elements, bodyStart: header.length };
}

function readProperty(args: string[]): Property {
  const typeOf = (word: string): NumberType => {
    const type = TYPES[word];
    if (!type) throw new Error(`unknown PLY type "${word}"`);
    return type;
  };
  if (args[0] === "list") return { countType: typeOf(args[1]!), type: typeOf(args[2]!), name: args[3]! };
  return { type: typeOf(args[0]!), name: args[1]! };
}

function readRow(element: Element, next: ReadNumber): Record<string, number | number[]> {
  const row: Record<string, number | number[]> = {};
  for (const { name, type, countType } of element.properties) {
    if (countType === undefined) row[name] = next(type);
    else row[name] = Array.from({ length: next(countType) }, () => next(type));
  }
  return row;
}

function textReader(bytes: Uint8Array): ReadNumber {
  const words = new TextDecoder().decode(bytes).split(/\s+/).filter((w) => w !== "");
  let at = 0;
  return () => {
    if (at >= words.length) throw new Error(ENDS_EARLY);
    return Number(words[at++]);
  };
}

function binaryReader(bytes: Uint8Array, start: number, littleEndian: boolean): ReadNumber {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = start;
  return (type) => {
    const size = BYTES[type];
    if (at + size > view.byteLength) throw new Error(ENDS_EARLY);
    const value = view[`get${type}`](at, littleEndian);
    at += size;
    return value;
  };
}
