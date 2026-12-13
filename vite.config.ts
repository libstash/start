import { cloudflare } from "@cloudflare/vite-plugin";
import devtools from "solid-devtools/vite";
import { defineConfig } from "vite";
import solidPlugin from "vite-plugin-solid";

export default defineConfig({
  plugins: [devtools(), solidPlugin(), cloudflare()],
  server: {
    port: 3000,
  },
  build: {
    target: "esnext",
  },
});
