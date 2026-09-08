import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "path";
import { copyFileSync, existsSync } from "fs";
import { execSync } from "child_process";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/** Same roots as `scripts/package-extension.mjs` — copied after Vite so the out dir is always loadable in Chrome. */
const STATIC_EXTENSION_FILES = [
  "manifest.json",
  "data-catalog-debug.js",
  "background.js",
  "content.js",
  "mapping-engine.js",
] as const;

function extensionStaticAssetsPlugin() {
  return {
    name: "data-catalog-extension-static",
    buildStart() {
      // Regenerate the IIFE bundle background.js `importScripts`s so it can never go stale.
      execSync("node scripts/build-mapping-engine.mjs", { cwd: __dirname, stdio: "inherit" });
    },
    closeBundle() {
      const outDir = path.join(__dirname, "dist/data-catalog-extension");
      for (const name of STATIC_EXTENSION_FILES) {
        const src = path.join(__dirname, name);
        if (!existsSync(src)) {
          throw new Error(
            `Extension build: missing required file ${name} (repo root).`
          );
        }
        copyFileSync(src, path.join(outDir, name));
      }

      const backendCfg = path.join(__dirname, "data_catalog_backend_config.json");
      const backendCfgExample = path.join(
        __dirname,
        "data_catalog_backend_config.example.json"
      );
      const backendCfgDest = path.join(outDir, "data_catalog_backend_config.json");
      if (existsSync(backendCfg)) {
        copyFileSync(backendCfg, backendCfgDest);
      } else if (existsSync(backendCfgExample)) {
        copyFileSync(backendCfgExample, backendCfgDest);
      } else {
        console.warn(
          "[data-catalog-extension] No data_catalog_backend_config.json — API calls will fail until you add one."
        );
      }
    },
  };
}

/** Builds the Chrome extension popup from React (`popup.html` → `dist/data-catalog-extension/`). */
export default defineConfig({
  plugins: [react(), extensionStaticAssetsPlugin()],
  /** Avoid copying `public/` (e.g. stray zips) into the loadable extension folder. */
  publicDir: false,
  base: "./",
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  build: {
    outDir: "dist/data-catalog-extension",
    emptyOutDir: true,
    rollupOptions: {
      input: {
        popup: path.resolve(__dirname, "popup.html"),
        options: path.resolve(__dirname, "options.html"),
      },
    },
  },
});
