import { describe, expect, it } from "vitest";
import { importMesh } from "../../../src/mesh/mesh-import.js";
import { CUBE, modelXml, objectXml, volume, zipOf } from "../../fixtures/mesh-files.js";

const ROOT = "3D/3dmodel.model";
const load = (entries: Record<string, string>, options = {}) => importMesh("a.3mf", zipOf(entries, options));

describe("3MF import", () => {
  it.each([["deflated", {}], ["stored", { store: true }], ["zip64", { zip64: true }]])("reads a %s package", async (_, options) => {
    const mesh = await load({ "[Content_Types].xml": "<Types/>", [ROOT]: modelXml(objectXml(1, CUBE), '<item objectid="1"/>') }, options);
    expect(mesh.vertices).toEqual(CUBE.vertices);
    expect(mesh.faces).toHaveLength(12);
  });

  it("converts the unit to mm", async () => {
    const mesh = await load({ [ROOT]: modelXml(objectXml(1, CUBE), '<item objectid="1"/>', "inch") });
    expect(mesh.vertices[6]![0]).toBeCloseTo(50.8);
    expect(volume(mesh)).toBeCloseTo(24 * 25.4 ** 3, 3);
  });

  it("applies item and component transforms, the inner one first", async () => {
    // 90 degrees about z in the component, then a shift by (10, 0, 0) on the plate
    const assembly = '<object id="2"><components><component objectid="1" transform="0 1 0 -1 0 0 0 0 1 0 0 0"/></components></object>';
    const mesh = await load({ [ROOT]: modelXml(objectXml(1, CUBE) + assembly, '<item objectid="2" transform="1 0 0 0 1 0 0 0 1 10 0 0"/>') });
    expect(mesh.vertices[1]).toEqual([10, 2, 0]);
    expect(volume(mesh)).toBeCloseTo(24);
  });

  it("keeps faces outward under a mirror", async () => {
    const mesh = await load({ [ROOT]: modelXml(objectXml(1, CUBE), '<item objectid="1" transform="-1 0 0 0 1 0 0 0 1 0 0 0"/>') });
    expect(volume(mesh)).toBeCloseTo(24);
  });

  it("joins every item, finds the root from .rels and follows component paths", async () => {
    const mesh = await load({
      "_rels/.rels": '<Relationships><Relationship Target="/3D/main.model" Id="r" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>',
      "3D/main.model": modelXml(
        '<object id="5"><components><component p:path="/3D/Objects/part.model" objectid="1"/></components></object>',
        '<item objectid="5"/><item objectid="5" transform="1 0 0 0 1 0 0 0 1 20 0 0"/>',
      ),
      "3D/Objects/part.model": modelXml(objectXml(1, CUBE), ""),
    });
    expect(mesh.faces).toHaveLength(24);
    expect(mesh.faces[12]!.every((v) => v >= 8)).toBe(true);
    expect(volume(mesh)).toBeCloseTo(48);
  });

  it("leaves out supports and modifiers", async () => {
    const parts = objectXml(1, CUBE) + objectXml(2, CUBE, 'type="other"') + objectXml(3, CUBE, 'type="support"') +
      '<object id="4"><components><component objectid="1"/><component objectid="2"/></components></object>';
    expect((await load({ [ROOT]: modelXml(parts, '<item objectid="4"/><item objectid="3"/>') })).faces).toHaveLength(12);
  });

  it("says what is wrong with a broken package", async () => {
    await expect(load({ "readme.txt": "hi" })).rejects.toThrow(/3dmodel\.model/);
    await expect(load({ [ROOT]: modelXml(objectXml(1, CUBE), "") })).rejects.toThrow(/build plate is empty/);
    await expect(load({ [ROOT]: modelXml(objectXml(1, CUBE), '<item objectid="8"/>') })).rejects.toThrow(/object 8/);
    const cut = zipOf({ [ROOT]: modelXml(objectXml(1, CUBE), '<item objectid="1"/>') });
    await expect(importMesh("a.3mf", cut.subarray(0, cut.length - 30))).rejects.toThrow(/not a complete zip/);
  });
});
