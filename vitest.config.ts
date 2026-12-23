import { configDefaults, defineConfig } from "vitest/config";
import { resolve } from "node:path";

export default defineConfig({
  test: {
    globals: false,
    environment: "node",
    include: ["tests/current/**/*.test.ts"],
    // copper routing, a minute each, deleted with the copper router
    exclude: [
      ...configDefaults.exclude,
      "tests/current/model/electronics-routing.test.ts",
      "tests/current/model/copper-svg-export.test.ts",
    ],
  },
  resolve: {
    alias: {
      "@kirigami": resolve(__dirname, "kirigami"),
    },
  },
});
