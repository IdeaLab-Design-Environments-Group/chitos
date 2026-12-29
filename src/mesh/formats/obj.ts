import type { PolyMesh } from "../../schema/design.js";
import type { Vec3 } from "../../schema/route-result.js";

export function parseObj(bytes: Uint8Array): PolyMesh {
  const vertices: Vec3[] = [];
  const faces: number[][] = [];
  let carried = "";
  new TextDecoder().decode(bytes).split(/\r?\n/).forEach((raw, i) => {
    const line = carried + raw.replace(/#.*/, "").trimEnd();
    if (line.endsWith("\\")) {
      carried = `${line.slice(0, -1)} `;
      return;
    }
    carried = "";
    const [tag, ...args] = line.trim().split(/\s+/);
    if (tag === "v") {
      const [x, y, z] = args.map(Number);
      if (![x, y, z].every(Number.isFinite)) throw new Error(`line ${i + 1} is not a vertex: "${line.trim()}"`);
      vertices.push([x!, y!, z!]);
    } else if (tag === "f") {
      if (args.length < 3) throw new Error(`the face on line ${i + 1} has fewer than three corners`);
      faces.push(args.map((corner) => {
        const n = Number(corner.split("/")[0]);
        // 1-based, or counted back from the last vertex so far
        const v = n > 0 ? n - 1 : vertices.length + n;
        if (!Number.isInteger(n) || n === 0 || v < 0 || v >= vertices.length) {
          throw new Error(`the face on line ${i + 1} has a bad vertex index "${corner}"`);
        }
        return v;
      }));
    }
  });
  return { vertices, faces };
}
