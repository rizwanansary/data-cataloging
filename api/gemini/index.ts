import type { VercelRequest, VercelResponse } from "@vercel/node";
import { withAuth } from "../_lib/auth.js";
import { generateJson } from "../_lib/gemini.js";
import type { PageSignals } from "../../src/lib/mapping-engine.js";

type FieldRoleMeta =
  | { kind: "select"; type: "singleSelect" | "multipleSelects"; choices: string[] }
  | { kind: "numeric" }
  | { kind: "multi" };

/**
 * Gemini's structured-output mode does not reliably populate open `additionalProperties`
 * maps — verified empirically: a `{type:"object", additionalProperties: {...}}` schema with
 * no declared `properties` consistently comes back as `{}` regardless of prompt instructions,
 * even with rich input data. Declaring each expected key as an explicit (non-required, nullable)
 * property fixes this, so the schema is built dynamically from the known role list instead of
 * using `additionalProperties`.
 *
 * Every role is still typed as `["string", "null"]` here, numeric roles included — a
 * `["number", "null"]` union was tried and quietly broke generation for those roles entirely
 * (empty results, no error), so numeric roles are instead enforced *after* generation: see
 * `extractNumericValue` below, which strips a numeric role's answer down to its first real
 * number and drops it if none is found, rather than trusting the model's own formatting.
 */
function buildValuesSchema(roles: string[]): Record<string, unknown> {
  const properties: Record<string, unknown> = {};
  for (const role of roles) properties[role] = { type: ["string", "null"] };
  return { type: "object", properties };
}

/** Numeric roles (price, rating…) are constrained after the fact, not via response schema (see
 *  buildValuesSchema) — pulls the first real number out of whatever Gemini returned, discarding
 *  everything else (currency symbols, units, stray trailing digits, instruction-echo garbage).
 *  Returns null when nothing number-shaped is present, so a bad answer is dropped, not saved. */
function extractNumericValue(raw: string): string | null {
  const match = raw.replace(/,/g, "").match(/-?\d+(?:\.\d+)?/);
  return match ? match[0] : null;
}

function buildPageExtractPrompt(
  signals: PageSignals,
  roles: string[],
  fieldSchemaByRole: Record<string, FieldRoleMeta> | undefined
) {
  const choiceEntries = Object.entries(fieldSchemaByRole ?? {}).filter(
    (entry): entry is [string, Extract<FieldRoleMeta, { kind: "select" }>] =>
      entry[1]?.kind === "select" && entry[1].choices.length > 0
  );
  const choiceSection = choiceEntries.length
    ? [
        "",
        "Some of the roles above are Airtable single/multi-select fields with a FIXED list of " +
          "allowed values (given below per role). For these, return only an exact, verbatim match " +
          "from that role's list — for a multipleSelects role, zero or more of them joined with " +
          '" | "; for a singleSelect role, at most one. Never invent a value outside the given list ' +
          "for these roles — if nothing on the page clearly matches one of them, omit the role " +
          "rather than picking the closest-sounding option.",
        JSON.stringify(
          Object.fromEntries(choiceEntries.map(([role, meta]) => [role, meta.choices])),
          null,
          2
        ),
      ]
    : [];

  const multiRoles = Object.entries(fieldSchemaByRole ?? {})
    .filter(([, meta]) => meta?.kind === "multi")
    .map(([role]) => role);
  const multiSection = multiRoles.length
    ? [
        "",
        `These roles can hold MULTIPLE distinct values at once: ${JSON.stringify(multiRoles)}. ` +
          'If the page lists more than one for a given role, join them with " | " literally — ' +
          'e.g. "Nate Silver | Eli Mckown-Dawson", not "Nate Silver and Eli Mckown-Dawson" and not ' +
          '"Nate Silver, Eli Mckown-Dawson". Never combine multiple distinct names/values into one ' +
          'un-split string for these roles — each one needs its own "|"-delimited segment so it ' +
          "becomes its own value, not prose describing several of them.",
      ]
    : [];

  return [
    "Canonical roles to fill in:",
    JSON.stringify(roles),
    ...choiceSection,
    ...multiSection,
    "",
    "Page signals:",
    JSON.stringify(
      {
        url: signals.url,
        title: signals.title,
        og: signals.og,
        meta: signals.meta,
        jsonLd: signals.jsonLd,
        textSample: (signals.textSample || "").slice(0, 12000),
      },
      null,
      2
    ),
  ].join("\n");
}

/**
 * Direct value extraction — reads the given page signals and returns the actual value for
 * each requested role right now, rather than authoring a reusable rule to be replayed later.
 * (An earlier version had Gemini write declarative extraction rules — source/key/regex — to
 * be cached and re-applied without further AI calls. That traded a Gemini call on every visit
 * for a rule that had to survive real-world page variance: sites like LinkedIn ship
 * content-hashed CSS classes that change every build, and the model's regex output sometimes
 * used PCRE syntax JS doesn't support. Direct extraction sidesteps all of that — the model
 * just reads what's in front of it, so there's no DSL to get wrong and nothing to go stale.)
 */
async function handlePageExtract(req: VercelRequest, res: VercelResponse) {
  const { signals, roles, fieldSchemaByRole } = req.body as {
    signals?: PageSignals;
    roles?: string[];
    fieldSchemaByRole?: Record<string, FieldRoleMeta>;
  };
  if (!signals?.url) {
    res.status(400).json({ ok: false, error: "signals.url is required" });
    return;
  }
  if (!roles?.length) {
    res.status(200).json({ ok: true, values: {} });
    return;
  }

  console.log("[DataCatalog:gemini] page-extract request", {
    url: signals.url,
    roles,
    fieldSchemaByRole,
    title: signals.title,
    textSampleLength: signals.textSample?.length ?? 0,
    textSamplePreview: (signals.textSample || "").slice(0, 800),
    // Full values, not just keys — this is what's actually available to extract from, so a
    // "nothing filled" report can be diagnosed from this log alone instead of re-inspecting the
    // live page by hand every time.
    og: signals.og,
    meta: signals.meta,
    jsonLd: signals.jsonLd,
  });

  const systemInstruction =
    "You read a webpage's OG tags, meta tags, JSON-LD, title, and visible text, and extract the " +
    "actual current value for each requested data role — not a rule or pattern, the real value " +
    "as it appears right now. Check every signal given: og/meta/jsonld first (cleanest), then the " +
    "<title> tag (e.g. strip a trailing \"| Site Name\" or \"- Site Name\" suffix for a name-like " +
    "role), then the visible text sample — many values (a location, a headline, a price, a rating) " +
    "only ever show up as plain page text with no matching og/meta/jsonld field, so check the text " +
    "sample before giving up on a role. For a role that should hold several values at once (e.g. " +
    'multiple organizations, multiple tags), return them joined with " | " in one string. Profile-' +
    "style pages (a person's own page on a professional/social network) commonly render, right " +
    'after the name: a connection-degree marker, a headline that\'s often "Role, Company" or "Role ' +
    'at Company", a standalone company name, then a location line as either "City, Region, Country" ' +
    'or "Region (Metropolitan/Bay) Area" — use this only as a hint for where to look, not an ' +
    "assumption; read the actual signals given. For a role whose name is clearly numeric (a rating, " +
    "a count, a follower count) return ONLY the bare number as plain digits — no surrounding words, " +
    "no thousands separators, and never more than one value. Work through every requested role " +
    "individually and check every signal for each one before deciding it's absent — don't stop " +
    "after finding one or two easy roles and leave the rest unchecked. If a role's value is " +
    "directly present in any signal (an exact og/meta tag, an explicit JSON-LD field, or stated " +
    "plainly in the visible text), always include it — that is not a guess, it's reading what's " +
    "there. Only omit a role when, after checking every signal, nothing on the page actually " +
    "states it; never fabricate a value with no basis in the given signals.";

  const responseSchema = {
    type: "object",
    properties: {
      values: buildValuesSchema(roles),
    },
    required: ["values"],
  };

  const result = await generateJson<{ values: Record<string, string | null> }>({
    systemInstruction,
    prompt: buildPageExtractPrompt(signals, roles, fieldSchemaByRole),
    responseSchema,
  });

  const roleSet = new Set(roles);
  const values: Record<string, string> = {};
  const droppedNumeric: Record<string, string> = {};
  for (const [role, value] of Object.entries(result.values ?? {})) {
    if (!roleSet.has(role) || typeof value !== "string" || !value.trim()) continue;
    if (fieldSchemaByRole?.[role]?.kind === "numeric") {
      const numeric = extractNumericValue(value.trim());
      if (numeric) values[role] = numeric;
      else droppedNumeric[role] = value.trim();
    } else {
      values[role] = value.trim();
    }
  }

  console.log("[DataCatalog:gemini] page-extract result", {
    url: signals.url,
    requestedRoles: roles,
    filledRoles: Object.keys(values),
    missingRoles: roles.filter((r) => !(r in values)),
    // A numeric role Gemini answered but with nothing number-shaped in it — the garbled/
    // instruction-echo failure mode this whole numeric path exists to catch.
    droppedNumeric,
    values,
  });

  res.status(200).json({ ok: true, values });
}

export default withAuth(async (req: VercelRequest, res: VercelResponse) => {
  if (req.method !== "POST") {
    res.status(405).json({ error: "Method not allowed" });
    return;
  }

  try {
    const { action } = req.body as { action?: "page-extract" };
    if (action !== "page-extract") {
      res.status(400).json({ ok: false, error: `Unknown action: ${action}` });
      return;
    }
    await handlePageExtract(req, res);
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error("[DataCatalog:gemini] page-extract failed", { error: msg });
    res.status(500).json({ ok: false, error: msg });
  }
});
