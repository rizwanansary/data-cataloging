const STRIP_QUERY_PREFIXES = [
  "https://docs.google.com/spreadsheets",
  "https://x.com",
  "https://twitter.com",
  "https://linkedin.com",
  "https://www.linkedin.com",
  "https://maven.com",
  "https://substack.com",
  "https://ycombinator.com",
];

const STRIP_PARAM_PREFIXES = ["utm_"];

export function cleanUrl(rawUrl: string): string {
  try {
    const url = new URL(rawUrl);
    const full = url.origin + url.pathname;

    for (const prefix of STRIP_QUERY_PREFIXES) {
      if (full.startsWith(prefix)) {
        url.search = "";
        url.hash = "";
        return url.toString();
      }
    }

    const keysToDelete: string[] = [];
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
