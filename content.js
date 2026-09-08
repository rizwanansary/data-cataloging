// Capture right-clicked link text for context menu actions
let lastLinkInfo = null;

const DATA_CATALOG_DBG = "[DataCatalog:debug]";

function dataCatalogDebugLocalTime() {
  const d = new Date();
  const p = (n, w = 2) => String(n).padStart(w, "0");
  return (
    `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T` +
    `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`
  );
}

document.addEventListener("contextmenu", (event) => {
  const link = event.target && event.target.closest ? event.target.closest("a[href]") : null;
  if (!link) return;
  const url = link.href;
  const text = (link.textContent || "").trim();
  lastLinkInfo = { url, text };
  console.log(DATA_CATALOG_DBG, dataCatalogDebugLocalTime(), "extension", "content.contextmenu.linkCaptured", {
    url,
    linkTextLength: text.length,
  });
  // `chrome.storage` can be missing when the extension context is invalidated (reload/update)
  // or in edge cases on some pages — avoid throwing in the page console.
  try {
    if (typeof chrome !== "undefined" && chrome.storage?.local) {
      chrome.storage.local.set({ lastLinkInfo });
    }
  } catch {
    // ignore — invalidated context or unavailable API
  }
}, true);

// ── Page signal extraction (for AI-assisted field mapping) ──

const TEXT_SAMPLE_MAX_LENGTH = 12000;

function extractPageSignals() {
  const og = {};
  document.querySelectorAll('meta[property^="og:"]').forEach((m) => {
    const key = m.getAttribute("property");
    if (key) og[key] = m.getAttribute("content") || "";
  });

  const meta = {};
  document.querySelectorAll("meta[name]").forEach((m) => {
    const key = m.getAttribute("name");
    if (key) meta[key] = m.getAttribute("content") || "";
  });

  const jsonLd = [...document.querySelectorAll('script[type="application/ld+json"]')]
    .map((s) => {
      try {
        return JSON.parse(s.textContent || "");
      } catch {
        return null;
      }
    })
    .filter(Boolean);

  const textSample = (document.body?.innerText || "").slice(0, TEXT_SAMPLE_MAX_LENGTH);

  return {
    url: location.href,
    title: document.title || "",
    og,
    meta,
    jsonLd,
    textSample,
  };
}

function normalizeLabel(s) {
  return (s || "").trim().toLowerCase().replace(/[:\s]+$/, "");
}

/** Looks up a value by its label in the common "spec table" patterns sites use for structured
 *  attributes (Amazon's product-details table, its detail-bullets list, and generic <dl> pairs).
 *  `candidateLabels` are tried in order; matching is case-insensitive and trailing-colon-agnostic. */
function resolveLabeledValue(candidateLabels) {
  const wanted = new Set(candidateLabels.map(normalizeLabel));

  // Pattern 1: <table><tr><th>Label</th><td>Value</td></tr></table> — e.g. Amazon's #prodDetails.
  for (const tr of document.querySelectorAll("table tr")) {
    const th = tr.querySelector("th");
    if (!th) continue;
    if (wanted.has(normalizeLabel(th.innerText))) {
      const value = tr.querySelector("td")?.innerText?.trim();
      if (value) return value;
    }
  }

  // Pattern 2: bold-label + value spans in a list item — e.g. Amazon's detail-bullets layout.
  for (const li of document.querySelectorAll("#detailBullets_feature_div li, .detail-bullet-list li")) {
    const spans = li.querySelectorAll("span");
    if (spans.length < 2) continue;
    if (wanted.has(normalizeLabel(spans[0].innerText))) {
      const value = spans[1]?.innerText?.trim();
      if (value) return value;
    }
  }

  // Pattern 3: generic definition list <dl><dt>Label</dt><dd>Value</dd></dl>.
  for (const dt of document.querySelectorAll("dl dt")) {
    if (wanted.has(normalizeLabel(dt.innerText))) {
      const value = dt.nextElementSibling?.tagName === "DD" ? dt.nextElementSibling.innerText?.trim() : null;
      if (value) return value;
    }
  }

  return null;
}

/** Strips a raw DOM text node down to its leading number — e.g. Amazon's rating badge reads
 *  "4.2 out of 5 stars" and its price reads "PKR4,382.52". Thousands separators are stripped
 *  first (otherwise "4,382.52" would match just "4", stopping at the comma). Falls back to the
 *  untouched text if nothing number-shaped is found, rather than silently dropping the value. */
function extractLeadingNumber(text) {
  const match = text.replace(/,/g, "").match(/-?\d+(?:\.\d+)?/);
  return match ? match[0] : text;
}

/** Resolve any "selector"/"table" extraction rules against the live DOM (requires page access,
 *  unlike og/meta/jsonld). `selector` rule.key may be a comma-separated CSS selector list
 *  (native fallback-through-alternatives); `rule.attr`, if set, reads that attribute (e.g. "src")
 *  instead of the element's own text. `table` rule.key is "|"-separated candidate row labels.
 *  `rule.transform: "leadingNumber"` reduces the resolved text to its first number. */
function resolveSelectorRules(rules) {
  const out = {};
  if (!rules) return out;
  for (const [role, rule] of Object.entries(rules)) {
    if (!rule) continue;
    try {
      let trimmed;
      if (rule.source === "table") {
        trimmed = resolveLabeledValue(rule.key.split("|"));
      } else if (rule.source === "selector") {
        const el = document.querySelector(rule.key);
        if (!el) continue;
        const value = rule.attr ? el.getAttribute(rule.attr) : el.innerText;
        trimmed = value?.trim();
      }
      if (!trimmed) continue;
      out[role] = rule.transform === "leadingNumber" ? extractLeadingNumber(trimmed) : trimmed;
    } catch {
      // invalid selector/table lookup — skip
    }
  }
  return out;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Some page widgets (a product image gallery, a rating badge, a spec table) hydrate client-side
 *  well after initial paint — confirmed on real Amazon pages, where the rating badge and product
 *  details table can take a couple seconds to populate. Retry DOM-sourced rules for up to ~4s
 *  before giving up, rather than missing a value purely because we asked too early — this only
 *  adds latency when something is genuinely still missing; it returns immediately once resolved. */
async function resolveSelectorRulesWithRetry(rules, attempts = 10, delayMs = 400) {
  const selectorRoleCount = Object.values(rules || {}).filter(
    (r) => r?.source === "selector" || r?.source === "table"
  ).length;
  let out = resolveSelectorRules(rules);
  for (let i = 1; i < attempts && Object.keys(out).length < selectorRoleCount; i++) {
    await sleep(delayMs);
    out = resolveSelectorRules(rules);
  }
  return out;
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.action !== "extractPageSignals") return false;
  (async () => {
    try {
      // `fast: true` (the popup's initial, non-blocking "prepare" round trip) takes one
      // immediate snapshot — no retry wait, so opening the popup never stalls on a slow
      // widget. The follow-up async round trip omits `fast`, getting the full retry budget
      // since it already runs in the background behind a loading spinner.
      const selectorResolved = message.fast
        ? resolveSelectorRules(message.rules)
        : await resolveSelectorRulesWithRetry(message.rules);
      // Re-read signals after any retry wait so og/meta/textSample reflect the same settled DOM.
      const signals = extractPageSignals();
      console.log(DATA_CATALOG_DBG, dataCatalogDebugLocalTime(), "extension", "content.extractPageSignals.ok", {
        url: signals.url,
        fast: !!message.fast,
        ogCount: Object.keys(signals.og).length,
        metaCount: Object.keys(signals.meta).length,
        jsonLdCount: signals.jsonLd.length,
        selectorResolvedCount: Object.keys(selectorResolved).length,
      });
      sendResponse({ ok: true, signals, selectorResolved });
    } catch (e) {
      sendResponse({ ok: false, error: e?.message || String(e) });
    }
  })();
  return true;
});
