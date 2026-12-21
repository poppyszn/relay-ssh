import { svelte } from "@sveltejs/vite-plugin-svelte";
import { defineConfig } from "vite";

// mode "dev" adds the checks that drive a real shell; the shipped app doesn't contain them.
export default defineConfig(({ mode }) => ({
  plugins: [svelte()],
  define: { __CHECKS__: JSON.stringify(mode === "dev") },
  build: {
    target: "safari17",
    assetsInlineLimit: 0,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes("@xterm/")) return "xterm";
          if (id.includes("/marked/")) return "marked";
          if (id.includes("/svelte/")) return "svelte";
        },
      },
    },
  },
}));
