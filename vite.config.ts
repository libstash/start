import devtools from "solid-devtools/vite";
import { defineConfig } from "vite";
import solidPlugin from "vite-plugin-solid";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig({
  plugins: [devtools(), solidPlugin(), VitePWA()],
  server: {
    port: 3000,
  },
  build: {
    target: "esnext",
  },
});
