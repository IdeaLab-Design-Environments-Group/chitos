import { existsSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";

const html = readFileSync("index.html", "utf8");

it("declares an inline favicon so the browser never requests /favicon.ico", () => {
  expect(html).toMatch(/<link rel="icon" href="data:image\/svg\+xml,/);
});

it("has the places main.ts fills", () => {
  for (const id of ["app", "workflow", "library"]) expect(html).toContain(`id="${id}"`);
});

it("fetches the core ahead, from where it is", () => {
  const [, path] = /<link rel="prefetch" [^>]*href="\/([^"]+)"/.exec(html)!;
  expect(existsSync(`public/${path}`)).toBe(true);
});
