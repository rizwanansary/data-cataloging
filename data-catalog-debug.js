/**
 * Debug logging for Data Catalog. Loaded by the service worker via importScripts.
 * Never log api_key or other secrets.
 */

const DATA_CATALOG_DEBUG_TAG = "[DataCatalog:debug]";

function dataCatalogDebugTimestamp() {
  const d = new Date();
  const p = (n, w = 2) => String(n).padStart(w, "0");
  return (
    `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T` +
    `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`
  );
}

function dataCatalogDebugSafeJson(value) {
  try {
    return JSON.parse(JSON.stringify(value));
  } catch {
    return value;
  }
}

function dataCatalogDebugExtension(operation, detail) {
  console.log(
    DATA_CATALOG_DEBUG_TAG,
    dataCatalogDebugTimestamp(),
    "extension",
    operation,
    detail !== undefined ? dataCatalogDebugSafeJson(detail) : ""
  );
}

/**
 * @param {object} payload — must not include api_key
 */
function dataCatalogDebugAirtable(payload) {
  console.log(
    DATA_CATALOG_DEBUG_TAG,
    dataCatalogDebugTimestamp(),
    "airtable",
    dataCatalogDebugSafeJson(payload)
  );
}

function dataCatalogDebugSchemaFields(tableDef) {
  const fields = tableDef?.fields || [];
  return fields.map((f) => ({
    name: f.name,
    type: f.type,
    options: f.options != null ? dataCatalogDebugSafeJson(f.options) : undefined,
  }));
}
