/**
 * In-popup navigation shortcuts (extension popup only).
 * Alt (Windows/Linux) / Option (macOS) + physical key — uses `code` so Mac Option
 * does not rely on `key` (which may be a special character, e.g. ƒ for Option+F).
 */
export type PopupFocusLetter = "T" | "N";

const CODE_FOR_LETTER: Record<PopupFocusLetter, string> = {
  T: "KeyT",
  N: "KeyN",
};

/** Alt+key codes always reserved for Title/Extra-fields-toggle/Notes navigation — a
 *  user-configured field shortcut may never claim one of these (see `matchPopupNavigationShortcut`,
 *  which checks T and E before any field row, so a field bound to them would just be unreachable). */
export const RESERVED_FIELD_SHORTCUT_CODES: ReadonlySet<string> = new Set([
  CODE_FOR_LETTER.T,
  "KeyE",
  CODE_FOR_LETTER.N,
]);

export function isPopupFocusShortcut(
  e: KeyboardEvent,
  letter: PopupFocusLetter
): boolean {
  if (!e.altKey || e.shiftKey || e.ctrlKey || e.metaKey) return false;
  return e.code === CODE_FOR_LETTER[letter];
}

/** Alt + a specific `KeyboardEvent.code` (e.g. KeyS), no other modifiers. */
export function isPopupAltShortcutCode(e: KeyboardEvent, code: string): boolean {
  if (!e.altKey || e.shiftKey || e.ctrlKey || e.metaKey) return false;
  return e.code === code;
}

/** Alt/Option navigation shortcuts that must not insert text into the focused field. */
export type PopupNavigationMatch =
  | { type: "title" }
  | { type: "notes" }
  | { type: "extra" }
  | { type: "field"; fieldKey: string };

/**
 * Returns a match when `e` is one of the registered Option/Alt+key navigation shortcuts.
 * Order matches `DataCatalogDrawer` behavior (T and field rows before N so codes stay unambiguous).
 * `fieldRows` is the active scenario's ordered field list (key + shortcutCode).
 */
export function matchPopupNavigationShortcut(
  e: Pick<
    KeyboardEvent,
    "altKey" | "shiftKey" | "ctrlKey" | "metaKey" | "code"
  >,
  fieldRows: readonly { key: string; shortcutCode: string }[]
): PopupNavigationMatch | null {
  if (!e.altKey || e.shiftKey || e.ctrlKey || e.metaKey) return null;

  if (e.code === CODE_FOR_LETTER.T) return { type: "title" };
  if (e.code === "KeyE") return { type: "extra" };

  for (const row of fieldRows) {
    if (e.code === row.shortcutCode) {
      return { type: "field", fieldKey: row.key };
    }
  }

  if (e.code === CODE_FOR_LETTER.N) return { type: "notes" };
  return null;
}
