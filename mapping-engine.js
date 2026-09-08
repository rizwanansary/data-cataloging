var DataCatalogMappingEngine = (() => {
  var __defProp = Object.defineProperty;
  var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
  var __getOwnPropNames = Object.getOwnPropertyNames;
  var __hasOwnProp = Object.prototype.hasOwnProperty;
  var __export = (target, all) => {
    for (var name in all)
      __defProp(target, name, { get: all[name], enumerable: true });
  };
  var __copyProps = (to, from, except, desc) => {
    if (from && typeof from === "object" || typeof from === "function") {
      for (let key of __getOwnPropNames(from))
        if (!__hasOwnProp.call(to, key) && key !== except)
          __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
    }
    return to;
  };
  var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

  // src/lib/mapping-engine.ts
  var mapping_engine_exports = {};
  __export(mapping_engine_exports, {
    FIELD_BLUEPRINTS: () => FIELD_BLUEPRINTS,
    MULTI_VALUE_ROLES: () => MULTI_VALUE_ROLES,
    SCENARIO_TEMPLATES: () => SCENARIO_TEMPLATES,
    applyDomainRules: () => applyDomainRules,
    autoAssignShortcutCode: () => autoAssignShortcutCode,
    buildCustomFieldMapping: () => buildCustomFieldMapping,
    mapRolesToAirtableFields: () => mapRolesToAirtableFields,
    resolvePreseededContactRules: () => resolvePreseededContactRules,
    resolveScenarioForHostname: () => resolveScenarioForHostname,
    selectorRules: () => selectorRules
  });
  var MULTI_VALUE_ROLES = /* @__PURE__ */ new Set(["organizations"]);
  var SCENARIO_TEMPLATES = {
    contact: {
      uiTemplate: "contact",
      label: "Networking",
      icon: "user-round",
      accentColor: "#5BA5E0",
      roles: [
        "name",
        "organizations",
        "url",
        "email",
        "notes",
        "stage",
        "location",
        "industry",
        "source",
        "priority",
        "followUpDate",
        "tags"
      ],
      // stage, priority, followUpDate, tags, and notes are the user's own pipeline/judgment calls.
      autofillRoles: ["name", "organizations", "email", "location", "industry", "source"],
      titleRole: "name",
      noteRole: "notes",
      primaryRoles: ["stage", "priority", "followUpDate", "tags"],
      collapsedRoles: ["organizations", "location", "industry", "source", "email"],
      roleRowMeta: {
        stage: { label: "Stage", shortcutCode: "KeyS" },
        priority: { label: "Priority", shortcutCode: "KeyR" },
        followUpDate: { label: "Follow Up", shortcutCode: "KeyD" },
        tags: { label: "Tags", shortcutCode: "KeyG" },
        organizations: { label: "Organizations", shortcutCode: "KeyJ" },
        location: { label: "Location", shortcutCode: "KeyL" },
        industry: { label: "Industry", shortcutCode: "KeyI" },
        source: { label: "Source", shortcutCode: "KeyO" },
        email: { label: "Email", shortcutCode: "KeyM" }
      }
    }
  };
  var FIELD_BLUEPRINTS = {
    contact: {
      url: { name: "LinkedIn URL", type: "url" },
      organizations: { name: "Organizations", type: "multipleSelects", options: { choices: [] } },
      email: { name: "Email", type: "email" },
      notes: { name: "Notes", type: "multilineText" },
      stage: {
        name: "Stage",
        type: "singleSelect",
        options: {
          choices: [{ name: "New" }, { name: "Contacted" }, { name: "Replied" }, { name: "Meeting" }, { name: "Closed" }]
        }
      },
      location: { name: "Location", type: "singleLineText" },
      industry: { name: "Industry", type: "singleLineText" },
      source: { name: "Source", type: "url" },
      priority: {
        name: "Priority",
        type: "singleSelect",
        options: { choices: [{ name: "High" }, { name: "Medium" }, { name: "Low" }] }
      },
      followUpDate: {
        name: "Follow Up Date",
        type: "date",
        options: { dateFormat: { name: "iso", format: "YYYY-MM-DD" } }
      },
      tags: { name: "Tags", type: "multipleSelects", options: { choices: [] } }
    }
  };
  function getJsonLdValues(obj, path) {
    const parts = path.split(".").map((p) => p.replace(/\[[^\]]*\]/g, "")).filter(Boolean);
    let cur = [obj];
    for (const part of parts) {
      const next = [];
      for (const item of cur) {
        if (item == null || typeof item !== "object") continue;
        const v = item[part];
        if (Array.isArray(v)) next.push(...v);
        else if (v != null) next.push(v);
      }
      cur = next;
    }
    return cur.map((v) => typeof v === "string" || typeof v === "number" || typeof v === "boolean" ? String(v) : null).filter((v) => !!v && v.trim() !== "");
  }
  function safeRegExp(pattern) {
    const inlineFlagMatch = pattern.match(/^\(\?([a-zA-Z]+)\)/);
    const body = inlineFlagMatch ? pattern.slice(inlineFlagMatch[0].length) : pattern;
    let flags = "m";
    for (const f of inlineFlagMatch?.[1] ?? "") {
      if ("ims".includes(f) && !flags.includes(f)) flags += f;
    }
    try {
      return new RegExp(body, flags);
    } catch {
      try {
        return new RegExp(pattern, "m");
      } catch {
        return null;
      }
    }
  }
  function applyDomainRules(signals, rules) {
    const out = {};
    for (const [role, rule] of Object.entries(rules)) {
      if (!rule || rule.source === "selector" || rule.source === "table") continue;
      let value = null;
      if (rule.source === "og") value = signals.og[rule.key] ?? null;
      else if (rule.source === "meta") value = signals.meta[rule.key] ?? null;
      else if (rule.source === "title") {
        if (rule.key) {
          const re = safeRegExp(rule.key);
          const m = re ? signals.title.match(re) : null;
          value = (m?.[1] ?? m?.[0])?.trim() || (re ? null : signals.title || null);
        } else {
          value = signals.title || null;
        }
      } else if (rule.source === "constant") value = rule.key;
      else if (rule.source === "url") {
        if (rule.transform === "domainOnly") {
          try {
            value = new URL(signals.url).hostname;
          } catch {
            value = signals.url;
          }
        } else if (rule.key) {
          const re = safeRegExp(rule.key);
          const m = re ? signals.url.match(re) : null;
          value = (m?.[1] ?? m?.[0])?.trim() || null;
        } else {
          value = signals.url;
        }
      } else if (rule.source === "jsonld") {
        const paths = rule.key.split("|").map((s) => s.trim()).filter(Boolean);
        const collected = [];
        for (const entry of signals.jsonLd) {
          for (const path of paths) collected.push(...getJsonLdValues(entry, path));
        }
        const unique = Array.from(new Set(collected));
        if (unique.length) value = unique.join("|");
      } else if (rule.source === "text") {
        const re = safeRegExp(rule.key);
        const match = re ? signals.textSample.match(re) : null;
        const hit = match?.[1] ?? match?.[0];
        if (hit?.trim()) value = hit.trim();
      }
      if (value != null && value !== "") out[role] = value;
    }
    return out;
  }
  function selectorRules(rules) {
    const out = {};
    for (const [role, rule] of Object.entries(rules)) {
      if (rule?.source === "selector") out[role] = rule;
    }
    return out;
  }
  function mapRolesToAirtableFields(roleValues, roleToField, fieldTypeByName) {
    const out = {};
    for (const [role, value] of Object.entries(roleValues)) {
      const fieldName = roleToField[role];
      if (!fieldName || value == null || value === "") continue;
      const isMulti = MULTI_VALUE_ROLES.has(role) || fieldTypeByName?.[fieldName] === "multipleSelects";
      out[fieldName] = isMulti ? value.split("|").map((s) => s.trim()).filter(Boolean) : [value];
    }
    return out;
  }
  function resolveScenarioForHostname(hostname, scenarios, history) {
    const scenarioId = history[hostname];
    if (scenarioId && scenarios.some((s) => s.id === scenarioId)) return scenarioId;
    return null;
  }
  function hostnameMatchesDomain(hostname, domain) {
    const d = domain.replace(/^www\./i, "").toLowerCase();
    const h = hostname.toLowerCase();
    return h === d || h.endsWith(`.${d}`);
  }
  function resolvePreseededContactRules(url) {
    const rules = {
      source: { source: "url" }
    };
    let hostname = "";
    try {
      hostname = new URL(url).hostname;
    } catch {
      hostname = "";
    }
    if (hostnameMatchesDomain(hostname, "linkedin.com")) {
      rules.name = { source: "title", key: "^([^|]+)" };
    }
    return rules;
  }
  var NON_PASSTHROUGH_FIELD_TYPES = /* @__PURE__ */ new Set([
    "formula",
    "rollup",
    "count",
    "multipleLookupValues",
    "createdTime",
    "lastModifiedTime",
    "createdBy",
    "lastModifiedBy",
    "autoNumber",
    "button",
    "externalSyncSource",
    "multipleRecordLinks",
    "multipleAttachments",
    "aiText"
  ]);
  var NOTE_FIELD_NAME_CANDIDATES = /* @__PURE__ */ new Set(["comments", "comment", "notes", "note", "description"]);
  var RESERVED_SHORTCUT_CODES = /* @__PURE__ */ new Set(["KeyT", "KeyE", "KeyN"]);
  var CUSTOM_PRIMARY_ROW_COUNT = 4;
  function autoAssignShortcutCode(label, taken) {
    const labelLetters = (label.match(/[a-zA-Z]/g) || []).map((c) => c.toUpperCase());
    for (const letter of labelLetters) {
      const code = `Key${letter}`;
      if (!RESERVED_SHORTCUT_CODES.has(code) && !taken.has(code)) {
        taken.add(code);
        return code;
      }
    }
    for (let i = 0; i < 26; i++) {
      const code = `Key${String.fromCharCode(65 + i)}`;
      if (!RESERVED_SHORTCUT_CODES.has(code) && !taken.has(code)) {
        taken.add(code);
        return code;
      }
    }
    return "";
  }
  function buildCustomFieldMapping(fields, primaryFieldId) {
    const writable = fields.filter((f) => !NON_PASSTHROUGH_FIELD_TYPES.has(f.type));
    const primaryField = writable.find((f) => f.id && f.id === primaryFieldId) ?? writable[0];
    const urlField = writable.find((f) => f !== primaryField && f.type === "url");
    const noteField = writable.find(
      (f) => f !== primaryField && f !== urlField && NOTE_FIELD_NAME_CANDIDATES.has(f.name.trim().toLowerCase())
    );
    const roleToField = {};
    if (primaryField) roleToField[primaryField.name] = primaryField.name;
    if (urlField) roleToField.url = urlField.name;
    if (noteField) roleToField[noteField.name] = noteField.name;
    const rowFields = writable.filter((f) => f !== primaryField && f !== urlField && f !== noteField);
    const takenCodes = /* @__PURE__ */ new Set();
    const roleRowMeta = {};
    for (const f of rowFields) {
      roleToField[f.name] = f.name;
      roleRowMeta[f.name] = { label: f.name, shortcutCode: autoAssignShortcutCode(f.name, takenCodes) };
    }
    return {
      roleToField,
      custom: {
        titleRole: primaryField?.name ?? "",
        noteRole: noteField?.name,
        primaryRoles: rowFields.slice(0, CUSTOM_PRIMARY_ROW_COUNT).map((f) => f.name),
        collapsedRoles: rowFields.slice(CUSTOM_PRIMARY_ROW_COUNT).map((f) => f.name),
        roleRowMeta
      }
    };
  }
  return __toCommonJS(mapping_engine_exports);
})();
