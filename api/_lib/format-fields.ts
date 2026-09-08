import type { AirtableTableSchema } from "./airtable.js";
import { cleanUrl } from "./url-cleaner.js";

/** Pulls the first number out of a value that may carry a currency symbol/code, thousands
 *  separators, or trailing junk (e.g. a Gemini answer that included surrounding page text
 *  alongside the actual number) — "PKR 2,770.98 · 33% savings..." → 2770.98. */
function parseNumericValue(raw: string): number | null {
  const match = raw.replace(/,/g, "").match(/-?\d+(?:\.\d+)?/);
  if (!match) return null;
  const n = parseFloat(match[0]);
  return Number.isNaN(n) ? null : n;
}

const SCHEMA_WRITE_SKIP_TYPES = new Set([
  "formula",
  "rollup",
  "lookup",
  "count",
  "createdTime",
  "lastModifiedTime",
  "createdBy",
  "lastModifiedBy",
  "button",
]);

/**
 * Convert popup field values (Record<field, string[]>) to the shape Airtable expects,
 * using the Meta schema to pick the right types.
 */
export function formatPopupFieldsForAirtable(
  schema: AirtableTableSchema | null,
  fieldValues: Record<string, string[]>,
  url: string,
  isUpdate: boolean,
  urlFieldName: string
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const cleanedLink = cleanUrl(url);
  out[urlFieldName] = cleanedLink;

  for (const [name, vals] of Object.entries(fieldValues ?? {})) {
    if (name === urlFieldName) continue;
    if (name === "Type") continue;
    if (!vals || !vals.length) continue;

    const trimEmpty = vals
      .map((v) => String(v).trim())
      .filter((s) => s.length > 0);
    if (!trimEmpty.length) continue;

    const def = schema?.fields?.find((f) => f.name === name);
    if (def && SCHEMA_WRITE_SKIP_TYPES.has(def.type)) continue;

    const t = def?.type;

    if (
      t === "multipleSelects" ||
      t === "multipleCollaborators" ||
      t === "multipleRecordLinks"
    ) {
      out[name] = trimEmpty;
    } else if (t === "singleSelect" || t === "singleCollaborator") {
      out[name] = trimEmpty[0];
    } else if (
      t === "number" ||
      t === "currency" ||
      t === "percent" ||
      t === "rating" ||
      t === "duration"
    ) {
      const n = parseNumericValue(trimEmpty[0]);
      if (n != null) out[name] = n;
    } else if (t === "checkbox") {
      const s = trimEmpty[0].toLowerCase();
      out[name] = s === "true" || s === "1" || s === "yes";
    } else if (t === "multilineText" || t === "richText") {
      out[name] = trimEmpty.join("\n");
    } else {
      out[name] = trimEmpty.length > 1 ? trimEmpty : trimEmpty[0];
    }
  }

  out[urlFieldName] = cleanedLink;

  if (!isUpdate) {
    const dd = schema?.fields?.find((f) => f.name === "Date Discovered");
    if (dd && out["Date Discovered"] == null) {
      out["Date Discovered"] = new Date().toISOString();
    }
  }

  return out;
}
