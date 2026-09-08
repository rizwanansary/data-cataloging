import type { VercelRequest, VercelResponse } from "@vercel/node";
import { withAuth } from "../_lib/auth.js";
import { fetchBases, fetchBaseTables, createField } from "../_lib/airtable.js";
import { FIELD_BLUEPRINTS } from "../../src/lib/mapping-engine.js";
import type { UiTemplate } from "../../src/lib/mapping-engine.js";

/** Consolidated (Vercel Hobby plan caps at 12 functions): action="bases" | "tables" | "ensure-fields". */
export default withAuth(async (req: VercelRequest, res: VercelResponse) => {
  if (req.method !== "POST") {
    res.status(405).json({ error: "Method not allowed" });
    return;
  }

  try {
    const { action, pat, baseId, tableId, uiTemplate } = req.body as {
      action?: "bases" | "tables" | "ensure-fields";
      pat?: string;
      baseId?: string;
      tableId?: string;
      uiTemplate?: UiTemplate;
    };

    if (!pat) {
      res.status(400).json({ ok: false, error: "pat is required" });
      return;
    }

    if (action === "tables") {
      if (!baseId) {
        res.status(400).json({ ok: false, error: "baseId is required" });
        return;
      }
      const tables = await fetchBaseTables(pat, baseId);
      res.status(200).json({ ok: true, tables });
      return;
    }

    if (action === "ensure-fields") {
      if (!baseId || !tableId || !uiTemplate || !FIELD_BLUEPRINTS[uiTemplate]) {
        res.status(400).json({ ok: false, error: "baseId, tableId, and a valid uiTemplate are required" });
        return;
      }

      const tables = await fetchBaseTables(pat, baseId);
      const table = tables.find((t) => t.id === tableId);
      if (!table) {
        res.status(404).json({ ok: false, error: `Table "${tableId}" not found in base` });
        return;
      }

      const byName = new Map(table.fields.map((f) => [f.name, f]));
      const primaryField = table.fields.find((f) => f.id === table.primaryFieldId) ?? table.fields[0];

      const roleToField: Record<string, string> = {
        name: primaryField.name,
      };

      const blueprint = FIELD_BLUEPRINTS[uiTemplate];
      // Sequential, not parallel — stays comfortably under Airtable's per-base rate limit.
      for (const [role, def] of Object.entries(blueprint)) {
        const existing = byName.get(def.name);
        if (existing) {
          roleToField[role] = existing.name;
          continue;
        }
        const created = await createField(pat, baseId, tableId, def);
        roleToField[role] = created.name;
      }

      res.status(200).json({ ok: true, uiTemplate, roleToField });
      return;
    }

    const bases = await fetchBases(pat);
    res.status(200).json({ ok: true, bases });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    res.status(500).json({ ok: false, error: msg });
  }
});
