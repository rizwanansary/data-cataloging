#!/usr/bin/env node
/**
 * Builds the React popup (Vite), copies MV3 static files into dist/data-catalog-extension/,
 * and creates dist/data-catalog-extension.zip for sideloading.
 */

import { copyFileSync, existsSync, rmSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";
import { execSync } from "child_process";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..");
const OUT_DIR = join(ROOT, "dist", "data-catalog-extension");
const ZIP_PATH = join(ROOT, "dist", "data-catalog-extension.zip");

const STATIC_EXTENSION_FILES = [
  "manifest.json",
  "data-catalog-debug.js",
  "background.js",
  "content.js",
  "mapping-engine.js",
];

function main() {
  console.log("Bundling mapping-engine.js…");
  execSync(`node "${join(ROOT, "scripts", "build-mapping-engine.mjs")}"`, {
    cwd: ROOT,
    stdio: "inherit",
  });

  for (const name of STATIC_EXTENSION_FILES) {
    const src = join(ROOT, name);
    if (!existsSync(src)) {
      console.error(`Missing required file: ${name}`);
      process.exit(1);
    }
  }

  const viteCli = join(ROOT, "node_modules", "vite", "bin", "vite.js");
  if (!existsSync(viteCli)) {
    console.error(
      "Vite not found at node_modules/vite. Run `npm install` in the repo root, then retry."
    );
    process.exit(1);
  }

  console.log("Building React extension popup (Vite)…\n");
  execSync(
    `node "${viteCli}" build --config vite.extension.config.ts`,
    {
      cwd: ROOT,
      stdio: "inherit",
      env: process.env,
      shell: true,
    }
  );

  const builtPopup = join(OUT_DIR, "popup.html");
  if (!existsSync(builtPopup)) {
    console.error("Vite did not produce dist/data-catalog-extension/popup.html");
    process.exit(1);
  }

  for (const name of STATIC_EXTENSION_FILES) {
    copyFileSync(join(ROOT, name), join(OUT_DIR, name));
  }

  const backendConfig = join(ROOT, "data_catalog_backend_config.json");
  const backendConfigExample = join(ROOT, "data_catalog_backend_config.example.json");
  if (existsSync(backendConfig)) {
    copyFileSync(backendConfig, join(OUT_DIR, "data_catalog_backend_config.json"));
    console.log("Included data_catalog_backend_config.json from repo root.");
  } else if (existsSync(backendConfigExample)) {
    copyFileSync(
      backendConfigExample,
      join(OUT_DIR, "data_catalog_backend_config.json")
    );
    console.log(
      "Included data_catalog_backend_config.example.json — edit backend_url and api_key before use."
    );
  } else {
    console.error(
      "No data_catalog_backend_config.json or data_catalog_backend_config.example.json found."
    );
    process.exit(1);
  }

  rmSync(ZIP_PATH, { force: true });
  try {
    execSync(`zip -r "${ZIP_PATH}" .`, {
      cwd: OUT_DIR,
      stdio: "inherit",
    });
  } catch {
    console.warn(
      "Could not run `zip` (optional). Load unpacked from dist/data-catalog-extension/."
    );
  }

  console.log("");
  console.log("Extension folder:", OUT_DIR);
  if (existsSync(ZIP_PATH)) console.log("Zip:", ZIP_PATH);
  console.log("");
  console.log(
    "Chrome: chrome://extensions → Developer mode → Load unpacked → select the folder above."
  );
  console.log("(Or unzip data-catalog-extension.zip and load that folder.)");
}

main();
