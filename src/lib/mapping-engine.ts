/**
 * Framework-free scenario/mapping engine shared by the popup (Vite/ESM) and the
 * MV3 service worker (esbuild IIFE bundle via scripts/build-mapping-engine.mjs —
 * background.js consumes it as the global `DataCatalogMappingEngine`).
 *
 * Two-layer AI mapping, both cached in chrome.storage.local (see scenario-storage.ts):
 *  1. Table mapping  — Airtable field name  ← canonical role   (once per base+table)
 *  2. Domain mapping — extraction rule      ← canonical role   (once per scenario+hostname)
 * Autofill chain: page signals → domain-mapping rules → canonical role values →
 *                 table-mapping → Airtable field values.
 */

export type UiTemplate = "contact";
export type ScenarioType = UiTemplate | "custom";
export type CanonicalRole = string;

export interface FieldRowMeta {
  label: string;
  shortcutCode: string; // KeyboardEvent.code, e.g. "KeyS"
}

export interface ScenarioTemplate {
  uiTemplate: UiTemplate;
  label: string;
  icon: string; // lucide-react icon name
  accentColor: string;
  /** Full canonical role vocabulary for this template (drives table-mapping/field provisioning). */
  roles: CanonicalRole[];
  /** Subset of `roles` that's objectively derivable from a page's own content — the only
   *  roles ever sent to Gemini's page-mapping call. Workflow/personal-judgment roles
   *  (priority, stage, followUpDate, notes...) are deliberately excluded; those
   *  are always left for the user to fill in, never guessed from the page. */
  autofillRoles: CanonicalRole[];
  /** Which role's value is edited in the header "Title" textarea. */
  titleRole: CanonicalRole;
  /** Which role (if any) is edited in the free-text Notes textarea. Falls back to
   *  heuristic NOTES_FIELD_CANDIDATES detection when unmapped or omitted. */
  noteRole?: CanonicalRole;
  /** Roles rendered as FieldEditor rows, always visible. */
  primaryRoles: CanonicalRole[];
  /** Roles rendered under "+N more fields", collapsed by default. */
  collapsedRoles: CanonicalRole[];
  roleRowMeta: Record<CanonicalRole, FieldRowMeta>;
}

/** Roles that hold multiple values (rendered as a pill/tag row, joined with "|" in constant rules).
 *  Exported so background.js can tell Gemini's page-extract prompt exactly which roles need
 *  pipe-joining, rather than relying on it to infer that from the role name alone. */
export const MULTI_VALUE_ROLES = new Set(["organizations"]);

export const SCENARIO_TEMPLATES: Record<UiTemplate, ScenarioTemplate> = {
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
      "tags",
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
      email: { label: "Email", shortcutCode: "KeyM" },
    },
  },
};

// ── Field blueprints (Contact) ──────────────────────────────────────────
// For the single built-in scenario, the extension provisions these columns onto
// whatever table the user connects (creating any that don't already exist by
// name) rather than mapping to an arbitrary existing schema — that AI-mapping
// treatment is reserved for "Custom" tables, whose columns are out of our control.

export interface FieldBlueprintDef {
  name: string;
  type: string;
  options?: Record<string, unknown>;
}

/** `title`/`name` roles are excluded — they always resolve to the table's existing primary field. */
export const FIELD_BLUEPRINTS: Record<UiTemplate, Record<string, FieldBlueprintDef>> = {
  contact: {
    url: { name: "LinkedIn URL", type: "url" },
    organizations: { name: "Organizations", type: "multipleSelects", options: { choices: [] } },
    email: { name: "Email", type: "email" },
    notes: { name: "Notes", type: "multilineText" },
    stage: {
      name: "Stage",
      type: "singleSelect",
      options: {
        choices: [{ name: "New" }, { name: "Contacted" }, { name: "Replied" }, { name: "Meeting" }, { name: "Closed" }],
      },
    },
    location: { name: "Location", type: "singleLineText" },
    industry: { name: "Industry", type: "singleLineText" },
    source: { name: "Source", type: "url" },
    priority: {
      name: "Priority",
      type: "singleSelect",
      options: { choices: [{ name: "High" }, { name: "Medium" }, { name: "Low" }] },
    },
    followUpDate: {
      name: "Follow Up Date",
      type: "date",
      options: { dateFormat: { name: "iso", format: "YYYY-MM-DD" } },
    },
    tags: { name: "Tags", type: "multipleSelects", options: { choices: [] } },
  },
};

// ── Page signal extraction ──────────────────────────────────────────────

export interface PageSignals {
  url: string;
  title: string;
  og: Record<string, string>;
  meta: Record<string, string>;
  jsonLd: unknown[];
  textSample: string;
}

// ── Extraction rules (domain mapping) ───────────────────────────────────

export type ExtractionSource = "og" | "meta" | "jsonld" | "title" | "url" | "selector" | "table" | "constant" | "text";

export interface ExtractionRule {
  source: ExtractionSource;
  /** og:property / meta name / dot-path into JSON-LD / CSS selector / regex / literal value for
   *  "constant" / "|"-separated candidate row labels for "table". Omit for "url"/"title" to mean
   *  "the whole value, no regex" — both fall back to the raw signal when key is unset. */
  key?: string;
  /** For "url": return only the hostname. For "selector"/"table": reduce the resolved text to
   *  its first number — applied by content.js, since that's where selector/table rules actually
   *  resolve. */
  transform?: "domainOnly" | "leadingNumber";
  /** For "selector": read this attribute (e.g. "src", "href") instead of the element's text. */
  attr?: string;
}

export type DomainRuleSet = Partial<Record<CanonicalRole, ExtractionRule>>;

/** Resolves a dot-path against a JSON-LD object, flattening through arrays at any step
 *  (e.g. `worksFor.name` when `worksFor` is itself an array of Organizations). */
function getJsonLdValues(obj: unknown, path: string): string[] {
  // Strip any array-index/bracket notation a model might emit (e.g. "worksFor[0]" or "[0].name")
  // — our flatten-through-arrays traversal below already covers every array element, so a plain
  // property name is all a path segment needs to be.
  const parts = path
    .split(".")
    .map((p) => p.replace(/\[[^\]]*\]/g, ""))
    .filter(Boolean);
  let cur: unknown[] = [obj];
  for (const part of parts) {
    const next: unknown[] = [];
    for (const item of cur) {
      if (item == null || typeof item !== "object") continue;
      const v = (item as Record<string, unknown>)[part];
      if (Array.isArray(v)) next.push(...v);
      else if (v != null) next.push(v);
    }
    cur = next;
  }
  return cur
    .map((v) => (typeof v === "string" || typeof v === "number" || typeof v === "boolean" ? String(v) : null))
    .filter((v): v is string => !!v && v.trim() !== "");
}

/**
 * Builds a RegExp from a model-authored pattern, defensively. Two things models (Gemini
 * included) get wrong for JS regex: (1) Python/PCRE-style inline flag groups like "(?m)" or
 * "(?i)" at the start of the pattern — JS's RegExp constructor doesn't support those, it takes
 * flags as a separate argument, so a raw `new RegExp("(?m)^foo$")` throws; (2) forgetting that
 * "^"/"$" need multiline mode to anchor per-line rather than to the whole string, which matters
 * a lot here since text samples are inherently multi-line. This strips a leading inline-flag
 * group (translating supported letters to real JS flags) and always includes "m" by default.
 */
function safeRegExp(pattern: string): RegExp | null {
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

/**
 * Resolve a DomainRuleSet against extracted page signals into canonical role values.
 * Does NOT handle "selector" or "table" rules (no DOM access here) — the caller (background.js)
 * merges those in separately from content.js's on-page resolution.
 */
export function applyDomainRules(
  signals: PageSignals,
  rules: DomainRuleSet
): Partial<Record<CanonicalRole, string>> {
  const out: Partial<Record<CanonicalRole, string>> = {};
  for (const [role, rule] of Object.entries(rules)) {
    if (!rule || rule.source === "selector" || rule.source === "table") continue;
    let value: string | null = null;
    if (rule.source === "og") value = signals.og[rule.key] ?? null;
    else if (rule.source === "meta") value = signals.meta[rule.key] ?? null;
    else if (rule.source === "title") {
      // `key`, if given, is a regex (first capture group, or full match) run against the
      // <title> tag — lets a rule strip a trailing "| Site Name" suffix, e.g. "^([^|]+)".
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
        // `key` is a regex (its first capture group, or full match) against the URL.
        const re = safeRegExp(rule.key);
        const m = re ? signals.url.match(re) : null;
        value = (m?.[1] ?? m?.[0])?.trim() || null;
      } else {
        value = signals.url;
      }
    } else if (rule.source === "jsonld") {
      // `key` may be multiple dot-paths separated by "|" to combine several properties/array
      // entries into one multi-value role (e.g. "worksFor.name|alumniOf.name" for organizations).
      const paths = rule.key.split("|").map((s) => s.trim()).filter(Boolean);
      const collected: string[] = [];
      for (const entry of signals.jsonLd) {
        for (const path of paths) collected.push(...getJsonLdValues(entry, path));
      }
      const unique = Array.from(new Set(collected));
      if (unique.length) value = unique.join("|");
    } else if (rule.source === "text") {
      // `key` is a regex (its first capture group, or the full match if none) run against
      // the page's visible text sample — for values that only ever appear as free text
      // (e.g. a location like "Atlanta Metropolitan Area") with no og/meta/jsonld equivalent.
      const re = safeRegExp(rule.key);
      const match = re ? signals.textSample.match(re) : null;
      const hit = match?.[1] ?? match?.[0];
      if (hit?.trim()) value = hit.trim();
    }
    if (value != null && value !== "") out[role] = value;
  }
  return out;
}

/** Roles resolved via "selector" rules must be applied by the DOM-aware content script. */
export function selectorRules(rules: DomainRuleSet): DomainRuleSet {
  const out: DomainRuleSet = {};
  for (const [role, rule] of Object.entries(rules)) {
    if (rule?.source === "selector") out[role] = rule;
  }
  return out;
}

// ── Table mapping application ───────────────────────────────────────────

export type RoleToFieldMap = Partial<Record<CanonicalRole, string>>;

/**
 * Canonical role values → Airtable field values, keyed by actual field name.
 * A role with no mapped Airtable field is silently dropped (hidden, not shown disabled).
 * Multi-value roles split on "|" so a constant rule (or a Gemini multipleSelects answer) can
 * carry several values. The built-in Contact template's known multi-value role (organizations)
 * is always treated this way; `fieldTypeByName` (the table's real Airtable schema, when
 * available) additionally covers any *other* multipleSelects field — a Custom scenario's field
 * has no role in MULTI_VALUE_ROLES to fall back on, since its role IS just its own field name.
 */
export function mapRolesToAirtableFields(
  roleValues: Partial<Record<CanonicalRole, string>>,
  roleToField: RoleToFieldMap,
  fieldTypeByName?: Record<string, string>
): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const [role, value] of Object.entries(roleValues)) {
    const fieldName = roleToField[role];
    if (!fieldName || value == null || value === "") continue;
    const isMulti = MULTI_VALUE_ROLES.has(role) || fieldTypeByName?.[fieldName] === "multipleSelects";
    out[fieldName] = isMulti
      ? value.split("|").map((s) => s.trim()).filter(Boolean)
      : [value];
  }
  return out;
}

// ── Scenario resolution (for keyboard-shortcut quick-save) ─────────────

export interface ScenarioLike {
  id: string;
}

/**
 * Which scenario was last used to save on this hostname, so quick-save can pick the right
 * one without asking. `history` is a plain `{hostname: scenarioId}` map — no AI output cached,
 * just "you used scenario X here last time."
 */
export function resolveScenarioForHostname(
  hostname: string,
  scenarios: ScenarioLike[],
  history: Record<string, string>
): string | null {
  const scenarioId = history[hostname];
  if (scenarioId && scenarios.some((s) => s.id === scenarioId)) return scenarioId;
  return null;
}

// ── Preseeded contact-scenario domain rules ─────────────────────────────

function hostnameMatchesDomain(hostname: string, domain: string): boolean {
  const d = domain.replace(/^www\./i, "").toLowerCase();
  const h = hostname.toLowerCase();
  return h === d || h.endsWith(`.${d}`);
}

/**
 * LinkedIn's CSS classes are content-hashed per build (verified against a live capture —
 * no stable class names survive their SPA rebuilds), so selector-based scraping is a dead
 * end there. But the <title> tag is reliably "{Name} | LinkedIn" — a deterministic, zero-cost
 * rule for the one field that matters most and needs no guessing.
 *
 * "source" (where this contact was found) always just means the current page's own URL — that's
 * true on every site, not only LinkedIn, and needs no page-reading at all, so it's preseeded
 * unconditionally and never sent to Gemini.
 */
export function resolvePreseededContactRules(url: string): DomainRuleSet {
  const rules: DomainRuleSet = {
    source: { source: "url" },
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

// ── Custom-table field mapping (no canonical role vocabulary) ──────────────────────────
//
// A Custom scenario has no fixed template — it's whatever table the user connected. Rather
// than mapping its columns onto the built-in Contact role vocabulary (which drops any field
// that vocabulary didn't anticipate, e.g. a recipe table's "Cook Time"), every writable
// field passes through 1:1 using its own name as its own canonical role. There's nothing to
// review or get wrong, so connecting a Custom table needs no Gemini call and no mapping step —
// see `buildCustomFieldMapping`. Objective-vs-subjective filtering for autofill instead happens
// per-visit: every field is offered to Gemini's page-extract call, and its own prompt-driven
// judgment (already: "only include a role when reasonably confident... omit roles you can't
// find") naturally leaves fields with no page signal (a personal rating, a status checkbox) blank.

/** Airtable field types that are computed/read-only or need a non-string value shape (record
 *  links, attachments) — never eligible for passthrough, since Data Catalog only reads/writes
 *  plain string values. */
const NON_PASSTHROUGH_FIELD_TYPES = new Set([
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
  "aiText",
]);

/** Same heuristic candidates as bookmark-schema.ts's NOTES_FIELD_CANDIDATES, duplicated here
 *  (rather than imported) to keep this file dependency-free for its esbuild IIFE bundle. */
const NOTE_FIELD_NAME_CANDIDATES = new Set(["comments", "comment", "notes", "note", "description"]);

/** Alt+key codes reserved for Title/Extra-fields-toggle/Notes navigation (mirrors
 *  popup-shortcuts.ts's RESERVED_FIELD_SHORTCUT_CODES) — never auto-assigned to a field. */
const RESERVED_SHORTCUT_CODES = new Set(["KeyT", "KeyE", "KeyN"]);

/** How many custom fields render as always-visible rows before the rest collapse under
 *  "+N more fields" — matches the built-in template's primaryRoles convention. */
const CUSTOM_PRIMARY_ROW_COUNT = 4;

/** Picks an unused Alt+letter shortcut for a field label: first tries a letter drawn from the
 *  label itself (so shortcuts stay mnemonic), then falls back through A–Z. Mutates `taken` with
 *  whatever it assigns so the caller can loop over a table's fields without collisions. */
export function autoAssignShortcutCode(label: string, taken: Set<string>): string {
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
  return ""; // exhausted all 26 letters — a table would need >23 passthrough fields to hit this
}

export interface CustomTableField {
  id?: string;
  name: string;
  type: string;
}

/** The subset of ScenarioTemplate a Custom scenario needs to render — everything else
 *  (label/icon/accentColor/roles/autofillRoles) lives on ScenarioConfig itself instead, since
 *  there's no fixed template to source them from. */
export type CustomFieldMeta = Pick<
  ScenarioTemplate,
  "titleRole" | "noteRole" | "primaryRoles" | "collapsedRoles" | "roleRowMeta"
>;

/**
 * Identity-maps a Custom table's own fields into role values, no Gemini call involved: the
 * primary field becomes the title, a field matching NOTE_FIELD_NAME_CANDIDATES becomes the
 * notes field, a "url" field becomes the record key, and everything else renders as a field
 * row (first `CUSTOM_PRIMARY_ROW_COUNT` visible, the rest collapsed) in the table's own
 * column order.
 */
export function buildCustomFieldMapping(
  fields: CustomTableField[],
  primaryFieldId?: string
): { roleToField: RoleToFieldMap; custom: CustomFieldMeta } {
  const writable = fields.filter((f) => !NON_PASSTHROUGH_FIELD_TYPES.has(f.type));
  const primaryField = writable.find((f) => f.id && f.id === primaryFieldId) ?? writable[0];
  const urlField = writable.find((f) => f !== primaryField && f.type === "url");
  const noteField = writable.find(
    (f) => f !== primaryField && f !== urlField && NOTE_FIELD_NAME_CANDIDATES.has(f.name.trim().toLowerCase())
  );

  const roleToField: RoleToFieldMap = {};
  if (primaryField) roleToField[primaryField.name] = primaryField.name;
  if (urlField) roleToField.url = urlField.name;
  if (noteField) roleToField[noteField.name] = noteField.name;

  const rowFields = writable.filter((f) => f !== primaryField && f !== urlField && f !== noteField);
  const takenCodes = new Set<string>();
  const roleRowMeta: Record<CanonicalRole, FieldRowMeta> = {};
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
      roleRowMeta,
    },
  };
}
