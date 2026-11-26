import { defineConfig } from "astro/config";

const base = process.env.BASE_PATH ?? "/spanlift/";

export default defineConfig({
  output: "static",
  base: base.endsWith("/") ? base : `${base}/`,
});
