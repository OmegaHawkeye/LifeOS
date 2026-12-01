import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath, URL } from "node:url";
import { defineConfig } from "vite";

// pnpm dev:https serves this exact name through Caddyfile.dev.
const devHost = process.env.LIFEOS_DEV_HOST?.trim();

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    host: true,
    allowedHosts: [".local", ".ts.net", ...(devHost ? [devHost] : [])],
  },
  resolve: {
    // @lifeos/ui has its own node_modules; one React instance keeps its hooks working.
    dedupe: ["react", "react-dom"],
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
});
