import { defineConfig } from "vite";
import solidPlugin from "vite-plugin-solid";
import devtools from "solid-devtools/vite";
import { cloudflare } from "@cloudflare/vite-plugin";

export default defineConfig({
  plugins: [devtools(), solidPlugin(), cloudflare()],
  server: {
    port: 3000,
  },
  build: {
    target: "esnext",
  },
});
