import { NOTES_FIELD_CANDIDATES } from "./bookmark-schema";

const SUMMARY_SKIP_FIELDS = new Set<string>([
  "Title",
  "Date Discovered",
  "Last Modified",
  ...NOTES_FIELD_CANDIDATES,
]);

function fieldHasDisplayValues(vals: string[] | undefined): boolean {
  return !!vals?.some((s) => String(s).trim().length > 0);
}

/**
 * Lines like `Field: v1, v2` for an existing bookmark, excluding title, URL column, dates,
 * and notes columns (Notes / Comments / etc. — those stay in the bottom notes editor only).
 */
export function buildExistingBookmarkFieldSummaryLines(
  fieldValues: Record<string, string[]>,
  airtableUrlFieldName: string,
  preferredOrder: readonly string[] = []
): string[] {
  const excluded = new Set(SUMMARY_SKIP_FIELDS);
  excluded.add(airtableUrlFieldName);

  const ordered: string[] = [];
  const seen = new Set<string>();

  for (const name of preferredOrder) {
    if (excluded.has(name)) continue;
    if (!fieldHasDisplayValues(fieldValues[name])) continue;
    ordered.push(name);
    seen.add(name);
  }

  const rest = Object.keys(fieldValues)
    .filter(
      (k) =>
        !seen.has(k) &&
        !excluded.has(k) &&
        fieldHasDisplayValues(fieldValues[k])
    )
    .sort((a, b) => a.localeCompare(b));

  ordered.push(...rest);

  return ordered.map((name) => {
    const raw = fieldValues[name] ?? [];
    const tokens = raw
      .map((s) => String(s).trim().replace(/\s+/g, " "))
      .filter(Boolean);
    return `${name}: ${tokens.join(", ")}`;
  });
}
