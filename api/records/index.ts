import type { VercelRequest, VercelResponse } from "@vercel/node";
import { withAuth } from "../_lib/auth.js";
import { fetchSchema, findByUrl, createRecord, updateRecord } from "../_lib/airtable.js";
import { formatPopupFieldsForAirtable } from "../_lib/format-fields.js";
import { cleanUrl } from "../_lib/url-cleaner.js";

/** Consolidated (Vercel Hobby plan caps at 12 functions): action="prepare" | "save".
 *  Connection-parameterized sibling of api/bookmarks/{prepare,save}.ts for any user-connected table. */

async function handlePrepare(req: VercelRequest, res: VercelResponse) {
  const { pat, baseId, tableId, url, urlFieldName } = req.body as {
    pat?: string;
    baseId?: string;
    tableId?: string;
    url?: string;
    urlFieldName?: string;
  };

  if (!pat || !baseId || !tableId) {
    res.status(400).json({ ok: false, error: "pat, baseId, and tableId are required" });
    return;
  }
  if (!url) {
    res.status(400).json({ ok: false, error: "url is required" });
    return;
  }

  const connection = { pat, baseId, table: tableId };
  const cleaned = cleanUrl(url);
  const [schema, existingRecord] = await Promise.all([
    fetchSchema(connection),
    urlFieldName ? findByUrl(cleaned, connection, urlFieldName) : Promise.resolve(null),
  ]);

  res.status(200).json({ ok: true, schema, existingRecord, cleanedUrl: cleaned });
}

async function handleSave(req: VercelRequest, res: VercelResponse) {
  const { pat, baseId, tableId, url, urlFieldName, fieldValues, recordId } = req.body as {
    pat?: string;
    baseId?: string;
    tableId?: string;
    url?: string;
    urlFieldName?: string;
    fieldValues?: Record<string, string[]>;
    recordId?: string | null;
  };

  if (!pat || !baseId || !tableId) {
    res.status(400).json({ ok: false, error: "pat, baseId, and tableId are required" });
    return;
  }
  if (!url) {
    res.status(400).json({ ok: false, error: "url is required" });
    return;
  }

  const connection = { pat, baseId, table: tableId };
  const cleaned = cleanUrl(url);
  const schema = await fetchSchema(connection);
  const fields = formatPopupFieldsForAirtable(
    schema,
    fieldValues ?? {},
    cleaned,
    !!recordId,
    urlFieldName || "URL"
  );

  const record = recordId
    ? await updateRecord(recordId, fields, true, connection)
    : await createRecord(fields, true, connection);

  res.status(200).json({ ok: true, record });
}

export default withAuth(async (req: VercelRequest, res: VercelResponse) => {
  if (req.method !== "POST") {
    res.status(405).json({ error: "Method not allowed" });
    return;
  }

  try {
    const { action } = req.body as { action?: "prepare" | "save" };
    if (action === "save") {
      await handleSave(req, res);
    } else {
      await handlePrepare(req, res);
    }
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    res.status(500).json({ ok: false, error: msg });
  }
});
