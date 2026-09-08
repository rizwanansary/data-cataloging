/**
 * Clean a URL according to the configurable rules in config.js.
 * Rule 1 — Strip everything after ? for matching prefixes.
 * Rule 2 — Strip any param whose key starts with a blocked prefix.
 */
function cleanUrl(rawUrl) {
  try {
    const url = new URL(rawUrl);

    // Rule 1: full query strip for matching prefixes
    const full = url.origin + url.pathname;
    for (const prefix of STRIP_QUERY_PREFIXES) {
      if (full.startsWith(prefix)) {
        url.search = '';
        url.hash = '';
        return url.toString();
      }
    }

    // Rule 2: strip utm_ (and any other blocked-prefix) params
    const keysToDelete = [];
    for (const key of url.searchParams.keys()) {
      if (STRIP_PARAM_PREFIXES.some((p) => key.startsWith(p))) {
        keysToDelete.push(key);
      }
    }
    keysToDelete.forEach((k) => url.searchParams.delete(k));

    return url.toString();
  } catch {
    return rawUrl;
  }
}
