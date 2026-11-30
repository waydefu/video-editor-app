import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { injectDevCsp } from "./src/shared/dev-csp";

// index.html carries the production CSP. The loopback dev origin (Vite HMR over http/ws) is added only while the
// dev server is serving the page, so the packaged app never allows connections to 127.0.0.1:5173.
function developmentCsp(): Plugin {
  return {
    name: "development-csp",
    apply: "serve",
    transformIndexHtml: injectDevCsp,
  };
}

export default defineConfig({
  base: "./",
  plugins: [react(), developmentCsp()],
  build: {
    outDir: "dist",
    emptyOutDir: true,
  },
});
