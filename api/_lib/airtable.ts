function env(name: string, fallback?: string): string {
  const v = process.env[name];
  if (v != null && v !== "") return v;
  if (fallback != null) return fallback;
  throw new Error(`Missing required environment variable: ${name}`);
}

function pat(): string {
  return env("AIRTABLE_PAT");
}
function baseId(): string {
  return env("AIRTABLE_BASE_ID");
}
function tableName(): string {
  return env("AIRTABLE_TABLE_NAME", "Bookmarks");
}
export function urlFieldName(): string {
  return env("AIRTABLE_URL_FIELD", "Link");
}

const BASE = "https://api.airtable.com/v0";

/**
 * Optional per-request connection, so a single call can target any user-connected
 * base/table/PAT instead of the env-configured default. Every function below falls
 * back to the env vars when `connection` is omitted.
 */
export interface AirtableConnection {
  pat: string;
  baseId: string;
  /** Table id (preferred, stable) or name. */
  table: string;
}

function resolvePat(c?: AirtableConnection): string {
  return c?.pat || pat();
}
function resolveBaseId(c?: AirtableConnection): string {
  return c?.baseId || baseId();
}
function resolveTable(c?: AirtableConnection): string {
  return c?.table || tableName();
}

function headers(c?: AirtableConnection): Record<string, string> {
  return {
    Authorization: `Bearer ${resolvePat(c)}`,
    "Content-Type": "application/json",
  };
}

export interface AirtableTableSchema {
  id: string;
  name: string;
  primaryFieldId?: string;
  fields: Array<{
    id?: string;
    name: string;
    type: string;
    options?: { choices?: Array<{ id?: string; name: string; color?: string }> };
  }>;
}

/** All tables (with full field schema) in a base — the unfiltered Meta API response. */
export async function fetchBaseTables(
  connectionPat: string,
  connectionBaseId: string
): Promise<AirtableTableSchema[]> {
  const url = `${BASE}/meta/bases/${connectionBaseId}/tables`;
  const resp = await fetch(url, { headers: { Authorization: `Bearer ${connectionPat}` } });
  if (!resp.ok) throw new Error(`Schema fetch failed: ${resp.status}`);
  const data = (await resp.json()) as { tables?: AirtableTableSchema[] };
  return data.tables ?? [];
}

export async function fetchSchema(connection?: AirtableConnection): Promise<AirtableTableSchema> {
  const tables = await fetchBaseTables(resolvePat(connection), resolveBaseId(connection));
  const wanted = resolveTable(connection);
  const table = tables.find((t) => t.id === wanted || t.name === wanted);
  if (!table) throw new Error(`Table "${wanted}" not found in base`);
  return table;
}

export interface AirtableFieldDef {
  name: string;
  type: string;
  options?: Record<string, unknown>;
}

/** Adds a new column to an existing table (Meta API — requires schema.bases:write scope on the PAT). */
export async function createField(
  patValue: string,
  baseId: string,
  tableId: string,
  def: AirtableFieldDef
): Promise<{ id: string; name: string; type: string }> {
  const url = `${BASE}/meta/bases/${baseId}/tables/${tableId}/fields`;
  const resp = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${patValue}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(def),
  });
  if (!resp.ok) {
    const text = await resp.text();
    throw new Error(`Create field "${def.name}" failed: ${text}`);
  }
  return resp.json();
}

export interface AirtableBaseSummary {
  id: string;
  name: string;
  permissionLevel: string;
}

/** Bases the given PAT can access — used by the options page's base picker. */
export async function fetchBases(patValue: string): Promise<AirtableBaseSummary[]> {
  const url = `${BASE}/meta/bases`;
  const resp = await fetch(url, { headers: { Authorization: `Bearer ${patValue}` } });
  if (!resp.ok) throw new Error(`Bases fetch failed: ${resp.status}`);
  const data = (await resp.json()) as { bases?: AirtableBaseSummary[] };
  return data.bases ?? [];
}

export interface AirtableRecord {
  id: string;
  fields: Record<string, unknown>;
}

export async function findByUrl(
  cleanedUrl: string,
  connection?: AirtableConnection,
  urlField?: string
): Promise<AirtableRecord | null> {
  const field = urlField || urlFieldName();
  const formula = `{${field}} = "${cleanedUrl.replace(/"/g, '\\"')}"`;
  const endpoint = `${BASE}/${resolveBaseId(connection)}/${encodeURIComponent(resolveTable(connection))}?filterByFormula=${encodeURIComponent(formula)}&maxRecords=1`;

  const resp = await fetch(endpoint, {
    headers: { Authorization: `Bearer ${resolvePat(connection)}` },
  });
  if (!resp.ok) return null;

  const data = (await resp.json()) as { records?: AirtableRecord[] };
  return data.records?.[0] ?? null;
}

export async function createRecord(
  fields: Record<string, unknown>,
  typecast = true,
  connection?: AirtableConnection
): Promise<AirtableRecord> {
  const endpoint = `${BASE}/${resolveBaseId(connection)}/${encodeURIComponent(resolveTable(connection))}`;
  const resp = await fetch(endpoint, {
    method: "POST",
    headers: headers(connection),
    body: JSON.stringify({ records: [{ fields }], typecast }),
  });

  if (!resp.ok) {
    const text = await resp.text();
    throw new Error(text);
  }

  const data = (await resp.json()) as { records?: AirtableRecord[] };
  return data.records![0];
}

export async function updateRecord(
  recordId: string,
  fields: Record<string, unknown>,
  typecast = true,
  connection?: AirtableConnection
): Promise<AirtableRecord> {
  const endpoint = `${BASE}/${resolveBaseId(connection)}/${encodeURIComponent(resolveTable(connection))}`;
  const resp = await fetch(endpoint, {
    method: "PATCH",
    headers: headers(connection),
    body: JSON.stringify({ records: [{ id: recordId, fields }], typecast }),
  });

  if (!resp.ok) {
    const text = await resp.text();
    throw new Error(text);
  }

  const data = (await resp.json()) as { records?: AirtableRecord[] };
  return data.records![0];
}

export interface ListRecordsOptions {
  pageSize?: number;
  offset?: string;
  sort?: { field: string; direction?: "asc" | "desc" }[];
  filterByFormula?: string;
}

export interface ListRecordsResult {
  records: AirtableRecord[];
  offset?: string;
}

export async function listRecords(
  opts: ListRecordsOptions = {},
  connection?: AirtableConnection
): Promise<ListRecordsResult> {
  const params = new URLSearchParams();

  const size = Math.min(Math.max(opts.pageSize ?? 50, 1), 100);
  params.set("pageSize", String(size));

  if (opts.offset) params.set("offset", opts.offset);
  if (opts.filterByFormula) params.set("filterByFormula", opts.filterByFormula);

  if (opts.sort) {
    opts.sort.forEach((s, i) => {
      params.set(`sort[${i}][field]`, s.field);
      params.set(`sort[${i}][direction]`, s.direction ?? "desc");
    });
  }

  const endpoint = `${BASE}/${resolveBaseId(connection)}/${encodeURIComponent(resolveTable(connection))}?${params}`;
  const resp = await fetch(endpoint, {
    headers: { Authorization: `Bearer ${resolvePat(connection)}` },
  });

  if (!resp.ok) {
    const text = await resp.text();
    throw new Error(text);
  }

  const data = (await resp.json()) as {
    records?: AirtableRecord[];
    offset?: string;
  };
  return { records: data.records ?? [], offset: data.offset };
}

export async function deleteRecord(recordId: string, connection?: AirtableConnection): Promise<void> {
  const endpoint = `${BASE}/${resolveBaseId(connection)}/${encodeURIComponent(resolveTable(connection))}/${encodeURIComponent(recordId)}`;
  const resp = await fetch(endpoint, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${resolvePat(connection)}` },
  });

  if (!resp.ok) {
    const text = await resp.text();
    throw new Error(text);
  }
}
