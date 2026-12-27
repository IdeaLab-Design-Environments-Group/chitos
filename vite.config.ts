import { defineConfig } from "vite";

// a relative base works under any path, override with VITE_BASE
export default defineConfig({
  base: process.env.VITE_BASE ?? "./",
  server: { open: true },
  build: { outDir: "dist", emptyOutDir: true },
});
