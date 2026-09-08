importScripts("data-catalog-debug.js", "mapping-engine.js");

const BACKEND_CONFIG_URL = chrome.runtime.getURL("data_catalog_backend_config.json");

const DEFAULT_POPUP_BOUNDS = {
  width: 600,
  height: 770,
};

// ── Backend config ──

const _backendCfgCache = { value: null };

async function loadBackendConfig() {
  if (_backendCfgCache.value) return _backendCfgCache.value;
  let res;
  try {
    res = await fetch(BACKEND_CONFIG_URL);
  } catch {
    throw new Error(
      "Could not read data_catalog_backend_config.json. Add it next to manifest.json."
    );
  }
  if (!res.ok) {
    throw new Error(
      "data_catalog_backend_config.json missing or unreadable. Add it next to manifest.json."
    );
  }
  _backendCfgCache.value = await res.json();
  return _backendCfgCache.value;
}

async function backendFetch(path, options = {}) {
  const cfg = await loadBackendConfig();
  const url = `${cfg.backend_url.replace(/\/+$/, "")}${path}`;

  const headers = {
    "Content-Type": "application/json",
    "X-API-Key": cfg.api_key,
    ...(options.headers || {}),
  };

  const resp = await fetch(url, { ...options, headers });
  const data = await resp.json();

  if (!resp.ok || data.ok === false) {
    throw new Error(data.error || `Backend error: ${resp.status}`);
  }
  return data;
}

// ── Tab helpers ──

async function getActiveTabInfo() {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  return {
    url: tabs[0]?.url || "",
    title: tabs[0]?.title || "",
    tabId: tabs[0]?.id ?? null,
  };
}

function safeHostname(url) {
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
}

// ── chrome.storage.local helpers (plain-JS mirror of src/lib/scenario-storage.ts — keep shapes in sync) ──

function storageGet(key) {
  return new Promise((resolve) => {
    chrome.storage.local.get([key], (data) => resolve(data[key]));
  });
}

function storageSet(key, value) {
  return new Promise((resolve) => {
    chrome.storage.local.set({ [key]: value }, () => resolve());
  });
}

async function getScenarios() {
  return (await storageGet("scenarios")) || [];
}

async function getScenarioById(id) {
  const all = await getScenarios();
  return all.find((s) => s.id === id) || null;
}

async function getActiveScenarioId() {
  return (await storageGet("activeScenarioId")) || null;
}

async function setActiveScenarioId(id) {
  await storageSet("activeScenarioId", id);
  await storageSet("lastUsedScenarioId", id);
}

async function getLastUsedScenarioId() {
  return (await storageGet("lastUsedScenarioId")) || null;
}

async function getAirtablePat() {
  return (await storageGet("airtablePat")) || null;
}

function tableMappingKey(baseId, tableId) {
  return `tableMapping:${baseId}:${tableId}`;
}

async function getTableMapping(baseId, tableId) {
  return (await storageGet(tableMappingKey(baseId, tableId))) || null;
}

/** Which scenario was last used to save on a hostname — no AI output cached, just "used X here before." */
async function getScenarioHostnameHistory() {
  return (await storageGet("scenarioHostnameHistory")) || {};
}

async function recordScenarioForHostname(hostname, scenarioId) {
  const history = await getScenarioHostnameHistory();
  history[hostname] = scenarioId;
  await storageSet("scenarioHostnameHistory", history);
}

/** Resolve which scenario should handle a URL: used-here-before hostname hit → last used → first configured. */
async function resolveActiveScenarioId(url) {
  const scenarios = await getScenarios();
  if (!scenarios.length) return null;
  const hostname = safeHostname(url);
  const history = await getScenarioHostnameHistory();
  const byHostname = DataCatalogMappingEngine.resolveScenarioForHostname(hostname, scenarios, history);
  if (byHostname) return byHostname;
  const lastUsed = await getLastUsedScenarioId();
  if (lastUsed && scenarios.some((s) => s.id === lastUsed)) return lastUsed;
  return scenarios[0].id;
}

// ── Scenario-aware prepare/save (every scenario runs on a user-connected Airtable base/table) ──

function getPreseededRules(scenario, url) {
  // Custom scenarios are arbitrary user tables with no site-specific selectors defined for them.
  // Only the built-in Contact template gets deterministic domain rules.
  if (scenario.scenarioType === "custom") return null;
  if (scenario.uiTemplate === "contact") return DataCatalogMappingEngine.resolvePreseededContactRules(url);
  return null;
}

/**
 * A built-in scenario's field ordering/labels/autofill-eligibility come from its fixed
 * SCENARIO_TEMPLATES entry. A Custom scenario has no fixed template — that same shape lives in
 * its TableMapping.custom (computed once at connect time by buildCustomFieldMapping), and since
 * a Custom table has no curated "objective" subset, every one of its fields is autofill-eligible;
 * Gemini's own per-visit judgment (see resolveAiValues's prompt) is what actually decides
 * whether it can find a value for each, not a preset list.
 */
function effectiveTemplateForScenario(scenario, tableMapping) {
  if (scenario.scenarioType === "custom") {
    if (!tableMapping?.custom) return null;
    return {
      ...tableMapping.custom,
      autofillRoles: Object.keys(tableMapping.roleToField || {}).filter((r) => r !== "url"),
    };
  }
  return DataCatalogMappingEngine.SCENARIO_TEMPLATES[scenario.uiTemplate];
}

/**
 * Resolves whatever's derivable for free: deterministic preseeded rules (title regex, URL
 * regex, DOM selector — code-defined, never AI-authored, so nothing here can go stale the way
 * a cached AI-written rule could) plus the page's raw signals for whatever's left over. No
 * network call — this is the "instant" part of autofill. Takes one immediate DOM snapshot
 * (`fast: true`, no retry wait) so opening the popup never stalls on a slow-hydrating widget;
 * a role a widget hasn't rendered yet simply falls through to `remainingRoles`, which the
 * caller resolves via a second, non-blocking round trip (see the "resolveAiFieldValues" handler)
 * that retries the DOM lookup with a full budget before asking Gemini.
 */
async function resolvePreseededValues(scenario, url, tabId, template) {
  const preseeded = getPreseededRules(scenario, url);

  let signals = { url, title: "", og: {}, meta: {}, jsonLd: [], textSample: "" };
  let selectorResolved = {};
  if (tabId != null) {
    try {
      const resp = await chrome.tabs.sendMessage(tabId, { action: "extractPageSignals", rules: preseeded, fast: true });
      if (resp?.ok) {
        signals = resp.signals;
        selectorResolved = resp.selectorResolved || {};
      }
    } catch (e) {
      dataCatalogDebugExtension("resolvePreseededValues.extractSignals.error", { error: e?.message || String(e) });
    }
  }

  const nonDomPreseeded = {};
  for (const [role, rule] of Object.entries(preseeded || {})) {
    if (rule?.source !== "selector" && rule?.source !== "table") nonDomPreseeded[role] = rule;
  }
  const preseededValues = {
    ...DataCatalogMappingEngine.applyDomainRules(signals, nonDomPreseeded),
    ...selectorResolved,
  };

  const remainingRoles = (template?.autofillRoles || []).filter((r) => r !== "url" && !preseededValues[r]);
  return { signals, preseededValues, remainingRoles };
}

/**
 * Gemini only knows a role is a closed set of choices if we tell it — otherwise a singleSelect
 * field like "Industry" gets a free-text guess that may not exactly match any real Airtable
 * option (and since writes use typecast:true, a near-miss just creates a stray new option
 * instead of reusing the right one). Looks up each role's Airtable field in `schema` and, for
 * select-type fields, returns its exact choice list to include in the prompt.
 */
function fieldTypeByNameFromSchema(schema) {
  const out = {};
  for (const f of schema?.fields || []) out[f.name] = f.type;
  return out;
}

const NUMERIC_AIRTABLE_FIELD_TYPES = new Set(["number", "currency", "percent", "rating", "duration"]);

/** Per-role hints sent alongside a page-extract request so Gemini doesn't have to infer a
 *  role's shape from its name alone: "select" gets the exact allowed choices, "numeric" gets
 *  post-generation number extraction (see extractNumericValue in api/gemini/index.ts), "multi"
 *  gets an explicit instruction to pipe-join multiple values instead of writing prose like
 *  "X and Y" (observed: Gemini otherwise combines multiple organizations into one un-splittable chip). */
function buildFieldSchemaByRole(roles, schema, roleToField) {
  const out = {};
  const byName = new Map((schema?.fields || []).map((f) => [f.name, f]));
  for (const role of roles) {
    const fieldName = roleToField?.[role] || role;
    const field = byName.get(fieldName);
    if (field && (field.type === "singleSelect" || field.type === "multipleSelects")) {
      const choices = (field.options?.choices || []).map((c) => c.name).filter(Boolean);
      if (choices.length) {
        out[role] = { kind: "select", type: field.type, choices };
        continue;
      }
    }
    if (field && NUMERIC_AIRTABLE_FIELD_TYPES.has(field.type)) {
      out[role] = { kind: "numeric" };
      continue;
    }
    if (DataCatalogMappingEngine.MULTI_VALUE_ROLES.has(role) || field?.type === "multipleSelects") {
      out[role] = { kind: "multi" };
    }
  }
  return out;
}

/** Direct value extraction (not a cached rule) for whichever roles preseeded rules didn't cover. */
async function resolveAiValues(signals, roles, fieldSchemaByRole) {
  if (!roles.length) return {};
  const data = await backendFetch("/api/gemini", {
    method: "POST",
    body: JSON.stringify({ action: "page-extract", signals, roles, fieldSchemaByRole }),
  });
  return data.values || {};
}

/**
 * Fast path: deterministic preseeded values + title, mapped to Airtable field names, plus the
 * schema/existingRecord fetch — no Gemini wait. Returns `pendingAiRoles` + `signals` so the
 * caller can resolve the slower AI-derived fields separately (the popup does this as a second,
 * non-blocking round trip; quick-save resolves them inline since there's no UI to keep responsive).
 */
async function prepareRecordForScenarioInternal(scenario, url, title, tabId) {
  const tableMapping = await getTableMapping(scenario.airtable.baseId, scenario.airtable.tableId);
  const template = effectiveTemplateForScenario(scenario, tableMapping);
  const { signals, preseededValues, remainingRoles } = await resolvePreseededValues(scenario, url, tabId, template);

  const roleValues = { ...preseededValues };
  if (title && template?.titleRole && !roleValues[template.titleRole]) {
    roleValues[template.titleRole] = title;
  }

  const fieldValues = tableMapping
    ? DataCatalogMappingEngine.mapRolesToAirtableFields(roleValues, tableMapping.roleToField)
    : {};

  const pat = await getAirtablePat();
  const urlFieldName = tableMapping?.roleToField?.url;
  const prepared = await backendFetch("/api/records", {
    method: "POST",
    body: JSON.stringify({
      action: "prepare",
      pat,
      baseId: scenario.airtable.baseId,
      tableId: scenario.airtable.tableId,
      url,
      urlFieldName,
    }),
  });

  return {
    schema: prepared.schema,
    existingRecord: prepared.existingRecord,
    cleanedUrl: prepared.cleanedUrl,
    fieldValues,
    tableMapping,
    pendingAiRoles: remainingRoles,
    signals,
  };
}

/**
 * Resolves whichever roles a scenario's fast preseeded pass didn't cover: first re-attempts any
 * DOM-sourced preseeded rules among them with the full retry budget (a widget that hadn't
 * hydrated yet a moment ago often has by now), then asks Gemini for whatever's still missing.
 * Shared by the popup's second, non-blocking round trip and headless quick-save (which has no
 * UI to keep responsive, so it just awaits this inline).
 */
async function resolvePendingRoleValues(scenario, url, tabId, pendingRoles, fallbackSignals, tableMapping, schema) {
  if (!pendingRoles.length) return { values: {}, aiMapped: false };

  const preseeded = getPreseededRules(scenario, url);
  const pendingDomRules = {};
  for (const role of pendingRoles) {
    const rule = preseeded?.[role];
    if (rule && (rule.source === "selector" || rule.source === "table")) pendingDomRules[role] = rule;
  }

  let domValues = {};
  let signals = fallbackSignals;
  if (tabId != null && Object.keys(pendingDomRules).length) {
    try {
      const resp = await chrome.tabs.sendMessage(tabId, { action: "extractPageSignals", rules: pendingDomRules });
      if (resp?.ok) {
        domValues = resp.selectorResolved || {};
        if (resp.signals) signals = resp.signals;
      }
    } catch (e) {
      dataCatalogDebugExtension("resolvePendingRoleValues.retryDom.error", { error: e?.message || String(e) });
    }
  }

  const stillPendingRoles = pendingRoles.filter((r) => !domValues[r]);
  const fieldSchemaByRole = buildFieldSchemaByRole(stillPendingRoles, schema, tableMapping?.roleToField);
  const aiValues = await resolveAiValues(signals, stillPendingRoles, fieldSchemaByRole);
  return { values: { ...aiValues, ...domValues }, aiMapped: Object.keys(aiValues).length > 0 };
}

async function quickSaveForScenario(scenarioId, url, title, tabId) {
  const scenario = await getScenarioById(scenarioId);
  if (!scenario) {
    await showBadge("No scenario", "#dc2626");
    return;
  }

  dataCatalogDebugExtension("quickSaveForScenario.start", { scenarioId, url });
  const prepared = await prepareRecordForScenarioInternal(scenario, url, title, tabId);

  const { values: pendingValues, aiMapped } = await resolvePendingRoleValues(
    scenario,
    url,
    tabId,
    prepared.pendingAiRoles,
    prepared.signals,
    prepared.tableMapping,
    prepared.schema
  );
  let fieldValues = prepared.fieldValues;
  if (Object.keys(pendingValues).length && prepared.tableMapping) {
    const pendingFieldValues = DataCatalogMappingEngine.mapRolesToAirtableFields(
      pendingValues,
      prepared.tableMapping.roleToField,
      fieldTypeByNameFromSchema(prepared.schema)
    );
    fieldValues = { ...pendingFieldValues, ...fieldValues }; // preseeded/title fields win on overlap
  }

  const pat = await getAirtablePat();
  const data = await backendFetch("/api/records", {
    method: "POST",
    body: JSON.stringify({
      action: "save",
      pat,
      baseId: scenario.airtable.baseId,
      tableId: scenario.airtable.tableId,
      url,
      urlFieldName: prepared.tableMapping?.roleToField?.url,
      fieldValues,
      recordId: prepared.existingRecord?.id || null,
    }),
  });

  await recordScenarioForHostname(safeHostname(url), scenarioId);
  dataCatalogDebugExtension("quickSaveForScenario.complete", { recordId: data.record?.id, aiMapped });
  await showBadge(aiMapped ? "AI-mapped ✓" : "Saved", "#16a34a");
}

// ── Badge ──

async function showBadge(text, color = "#1f6feb", durationMs = 2000) {
  dataCatalogDebugExtension("showBadge", { text, color, durationMs });
  try {
    await chrome.action.setBadgeBackgroundColor({ color });
    await chrome.action.setBadgeText({ text: "OK" });
    await chrome.action.setTitle({ title: text });
    setTimeout(() => {
      chrome.action.setBadgeText({ text: "" });
      chrome.action.setTitle({ title: "Data Catalog" });
    }, durationMs);
  } catch {
    // ignore badge errors
  }
}

// ── Popup ──

async function openManualPopup(url, existingRecord = null) {
  const tabInfo = await getActiveTabInfo();
  dataCatalogDebugExtension("openManualPopup", {
    url,
    pageTitle: tabInfo.title || "",
    hasExistingRecord: !!existingRecord,
    existingRecordId: existingRecord?.id,
  });
  await chrome.storage.local.set({
    lastActiveUrl: url,
    lastActiveTitle: tabInfo.title || "",
    lastActiveTabId: tabInfo.tabId ?? null,
    existingRecord: existingRecord,
  });
  await chrome.windows.create({
    url: chrome.runtime.getURL("popup.html"),
    type: "popup",
    ...DEFAULT_POPUP_BOUNDS,
  });
}

async function openCurationMode(url) {
  dataCatalogDebugExtension("openCurationMode.start", { url });
  await openManualPopup(url, null);
}

async function openCurationModeForScenario(scenarioId, url) {
  const scenario = await getScenarioById(scenarioId);
  if (!scenario) {
    await openCurationMode(url);
    return;
  }
  dataCatalogDebugExtension("openCurationModeForScenario.start", { scenarioId, url });
  await setActiveScenarioId(scenarioId);
  await openManualPopup(url, null);
}

// ── Icon click: single click opens the extension popup ──

chrome.action.onClicked.addListener(async () => {
  try {
    const { url } = await getActiveTabInfo();
    dataCatalogDebugExtension("action.onClicked", { action: "curationMode", url });
    if (!url) {
      dataCatalogDebugExtension("action.onClicked.aborted", { reason: "no_active_url" });
      return;
    }
    const scenarioId = await resolveActiveScenarioId(url);
    if (scenarioId) await openCurationModeForScenario(scenarioId, url);
    else await openCurationMode(url);
  } catch (e) {
    dataCatalogDebugExtension("action.onClicked.error", { error: e?.message || String(e) });
    await showBadge("Error", "#dc2626");
  }
});

// ── Message router ──

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  (async () => {
    try {
      const tabInfo =
        sender.tab?.id != null
          ? { tabId: sender.tab.id, url: sender.tab.url }
          : { tabId: null, url: null };
      dataCatalogDebugExtension("runtime.onMessage", {
        action: message?.action,
        fromTab: tabInfo,
      });

      if (message?.action === "showBadge") {
        await showBadge(message.text || "OK", message.color || "#16a34a");
        sendResponse({ ok: true });
        return;
      }

      if (message?.action === "listAirtableBases") {
        const data = await backendFetch("/api/airtable", {
          method: "POST",
          body: JSON.stringify({ action: "bases", pat: message.pat }),
        });
        sendResponse({ ok: true, bases: data.bases });
        return;
      }

      if (message?.action === "listAirtableTables") {
        const data = await backendFetch("/api/airtable", {
          method: "POST",
          body: JSON.stringify({ action: "tables", pat: message.pat, baseId: message.baseId }),
        });
        sendResponse({ ok: true, tables: data.tables });
        return;
      }

      if (message?.action === "ensureScenarioFields") {
        const data = await backendFetch("/api/airtable", {
          method: "POST",
          body: JSON.stringify({
            action: "ensure-fields",
            pat: message.pat,
            baseId: message.baseId,
            tableId: message.tableId,
            uiTemplate: message.uiTemplate,
          }),
        });
        sendResponse({ ok: true, uiTemplate: data.uiTemplate, roleToField: data.roleToField });
        return;
      }

      if (message?.action === "prepareRecordForScenario") {
        const scenarioId = message.scenarioId || (await getActiveScenarioId());
        const scenario = await getScenarioById(scenarioId);
        if (!scenario) throw new Error("No scenario configured yet. Open Options to connect one.");

        const tabId = message.tabId ?? (await storageGet("lastActiveTabId")) ?? null;
        const prepared = await prepareRecordForScenarioInternal(
          scenario,
          message.url,
          message.title || "",
          tabId
        );
        sendResponse({ ok: true, scenario, ...prepared });
        return;
      }

      if (message?.action === "resolveAiFieldValues") {
        // Second, slower round trip the popup fires right after "prepareRecordForScenario"
        // returns, so the UI can render instantly and only the still-pending fields show a
        // spinner. First re-attempts any DOM-sourced preseeded rules among the pending roles
        // WITH the full retry budget (safe now — this already runs behind a loading spinner,
        // unlike the fast path) since a widget that hadn't hydrated yet a moment ago often has
        // by now; whatever's still missing after that goes to Gemini.
        const scenarioId = message.scenarioId || (await getActiveScenarioId());
        const scenario = await getScenarioById(scenarioId);
        if (!scenario) throw new Error("No scenario configured yet. Open Options to connect one.");

        const tableMapping = await getTableMapping(scenario.airtable.baseId, scenario.airtable.tableId);
        const tabId = message.tabId ?? (await storageGet("lastActiveTabId")) ?? null;
        const { values, aiMapped } = await resolvePendingRoleValues(
          scenario,
          message.url || "",
          tabId,
          message.roles || [],
          message.signals,
          tableMapping,
          message.schema
        );
        const fieldValues = tableMapping
          ? DataCatalogMappingEngine.mapRolesToAirtableFields(
              values,
              tableMapping.roleToField,
              fieldTypeByNameFromSchema(message.schema)
            )
          : {};
        sendResponse({ ok: true, fieldValues, aiMapped });
        return;
      }

      if (message?.action === "saveRecordForScenario") {
        const scenarioId = message.scenarioId || (await getActiveScenarioId());
        const scenario = await getScenarioById(scenarioId);
        if (!scenario) throw new Error("No scenario configured yet. Open Options to connect one.");

        const pat = await getAirtablePat();
        const tableMapping = await getTableMapping(scenario.airtable.baseId, scenario.airtable.tableId);
        await backendFetch("/api/records", {
          method: "POST",
          body: JSON.stringify({
            action: "save",
            pat,
            baseId: scenario.airtable.baseId,
            tableId: scenario.airtable.tableId,
            url: message.url,
            urlFieldName: tableMapping?.roleToField?.url,
            fieldValues: message.fieldValues || {},
            recordId: message.recordId || null,
          }),
        });

        await recordScenarioForHostname(safeHostname(message.url), scenario.id);
        await showBadge("Saved", "#16a34a");
        sendResponse({ ok: true });
        return;
      }

      if (message?.action === "setActiveScenario") {
        await setActiveScenarioId(message.scenarioId);
        sendResponse({ ok: true });
        return;
      }

      dataCatalogDebugExtension("runtime.onMessage.unhandled", {
        action: message?.action,
      });
      sendResponse({ ok: false, error: "Unknown action" });
    } catch (error) {
      dataCatalogDebugExtension("runtime.onMessage.error", {
        action: message?.action,
        error: error.message,
      });
      sendResponse({ ok: false, error: error.message });
    }
  })();

  return true;
});

// ── Install / startup ──

chrome.runtime.onInstalled.addListener(async (details) => {
  dataCatalogDebugExtension("runtime.onInstalled", {
    reason: details.reason,
    previousVersion: details.previousVersion,
  });

  chrome.contextMenus.create({
    id: "quickBookmark",
    title: "Catalog this page…",
    contexts: ["page"],
  });
  chrome.contextMenus.create({
    id: "quickBookmarkPageAuto",
    title: "Catalog page (Auto)",
    contexts: ["page"],
  });
  chrome.contextMenus.create({
    id: "quickBookmarkPageManual",
    title: "Catalog page (Manual)",
    contexts: ["page"],
  });
  chrome.contextMenus.create({
    id: "quickBookmarkLinkAuto",
    title: "Catalog link (Auto)",
    contexts: ["link", "selection"],
  });
  chrome.contextMenus.create({
    id: "quickBookmarkLinkManual",
    title: "Catalog link (Manual)",
    contexts: ["link", "selection"],
  });
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  const targetUrl = info.linkUrl || info.selectionText || tab?.url || "";
  dataCatalogDebugExtension("contextMenus.onClicked", {
    menuItemId: info.menuItemId,
    targetUrl: targetUrl || null,
    pageUrl: tab?.url,
    hasLinkUrl: !!info.linkUrl,
  });
  if (!targetUrl) {
    dataCatalogDebugExtension("contextMenus.onClicked.aborted", {
      reason: "no_target_url",
    });
    return;
  }

  const scenarioId = await resolveActiveScenarioId(targetUrl);

  if (
    info.menuItemId === "quickBookmark" ||
    info.menuItemId === "quickBookmarkPageManual" ||
    info.menuItemId === "quickBookmarkLinkManual"
  ) {
    if (scenarioId) await openCurationModeForScenario(scenarioId, targetUrl);
    else await openCurationMode(targetUrl);
    return;
  }

  if (
    info.menuItemId === "quickBookmarkPageAuto" ||
    info.menuItemId === "quickBookmarkLinkAuto"
  ) {
    try {
      const tabInfo = await getActiveTabInfo();
      if (scenarioId) await quickSaveForScenario(scenarioId, targetUrl, tabInfo.title || "", tabInfo.tabId);
      else await showBadge("No scenario", "#dc2626");
    } catch {
      await showBadge("Error", "#dc2626");
    }
  }
});

chrome.runtime.onStartup.addListener(() => {
  dataCatalogDebugExtension("runtime.onStartup", {});
});
