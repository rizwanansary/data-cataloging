#!/usr/bin/env node
/**
 * Bundles `src/lib/mapping-engine.ts` for the MV3 service worker (IIFE global).
 */
import { buildSync } from "esbuild";
import { join, dirname } from "path";
import { fileURLToPath } from "url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

buildSync({
  entryPoints: [join(root, "src/lib/mapping-engine.ts")],
  bundle: true,
  format: "iife",
  globalName: "DataCatalogMappingEngine",
  platform: "neutral",
  outfile: join(root, "mapping-engine.js"),
});

console.log("Wrote mapping-engine.js");
