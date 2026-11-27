import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// Builds into ../controller/web, which the controller embeds with //go:embed web. Relative base keeps it working behind any prefix.
export default defineConfig({
  base: "./",
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "@": path.resolve(__dirname, "./src") } },
  build: { outDir: "../controller/web", emptyOutDir: true },
  server: { proxy: { "/api": "http://localhost:8090" } },
});
