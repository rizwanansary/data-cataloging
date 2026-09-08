import { useState, useCallback, useEffect, useMemo, useRef } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { MessageSquareText, X, UserRound, LayoutGrid, Sparkles } from "lucide-react";
import { FieldEditor, type FieldEditorHandle } from "./FieldEditor";
import { matchPopupNavigationShortcut } from "@/lib/popup-shortcuts";
import { Textarea } from "@/components/ui/textarea";
import { MarkdownPreview } from "@/components/MarkdownPreview";
import type { PageContext } from "@/lib/page-context";
import {
  type BookmarkSchema,
  resolveNotesFieldNameForRecord,
} from "@/lib/bookmark-schema";
import {
  SCENARIO_TEMPLATES,
  type RoleToFieldMap,
  type CustomFieldMeta,
} from "@/lib/mapping-engine";
import type { ScenarioConfig, TableMapping } from "@/lib/scenario-storage";

const DRAWER_EASE = [0.16, 1, 0.3, 1] as const;
const TITLE_MAX_LENGTH = 120;
const DATE_DISCOVERED_FIELD = "Date Discovered";
const LAST_MODIFIED_FIELD = "Last Modified";
/** Treat LM and DD as the same instant if within this window (API / rounding). */
const TIMESTAMP_EQUAL_MS = 2000;

const SCENARIO_ICONS: Record<string, typeof UserRound> = {
  "user-round": UserRound,
  "layout-grid": LayoutGrid,
};

function formatAirtableDateForUi(raw: string): string {
  const t = raw.trim();
  if (!t) return "";
  const d = new Date(t);
  if (Number.isNaN(d.getTime())) return t;
  return d.toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

function firstNonEmptyFieldValue(
  fieldValues: Record<string, string[]>,
  fieldName: string
): string | null {
  const vals = fieldValues[fieldName];
  const raw = vals?.map((s) => String(s).trim()).find(Boolean);
  return raw ?? null;
}

function parseAirtableInstantMs(raw: string | null): number | null {
  if (!raw) return null;
  const t = new Date(raw.trim()).getTime();
  return Number.isNaN(t) ? null : t;
}

/**
 * Under-title timestamp when editing an existing row (URL already in Airtable).
 * Prefers "Last Modified" when LM is clearly after DD; same instant → "Date Discovered".
 */
function existingRecordTimestampSubline(
  fieldValues: Record<string, string[]>
): { discovered?: string; modified?: string } | null {
  const ddRaw = firstNonEmptyFieldValue(fieldValues, DATE_DISCOVERED_FIELD);
  const lmRaw = firstNonEmptyFieldValue(fieldValues, LAST_MODIFIED_FIELD);
  if (!ddRaw && !lmRaw) return null;

  const discovered = ddRaw ? formatAirtableDateForUi(ddRaw) : undefined;
  const modified = lmRaw ? formatAirtableDateForUi(lmRaw) : undefined;

  // Keep old equality window only to avoid showing two identical timestamps.
  const ddMs = parseAirtableInstantMs(ddRaw);
  const lmMs = parseAirtableInstantMs(lmRaw);
  if (ddMs != null && lmMs != null && Math.abs(lmMs - ddMs) <= TIMESTAMP_EQUAL_MS) {
    return { discovered };
  }

  return { discovered, modified };
}

function initFieldValues(
  pageContext: PageContext,
  titleFieldName: string,
  notesFieldName: string,
  initialFieldValues: Record<string, string[]> | null
): Record<string, string[]> {
  if (pageContext.existingFields) {
    const merged = { ...pageContext.existingFields };
    if (!merged[titleFieldName]?.[0]) {
      merged[titleFieldName] = [pageContext.title.slice(0, TITLE_MAX_LENGTH)];
    }
    if (
      pageContext.existingNotes != null &&
      pageContext.existingNotes !== "" &&
      !merged[notesFieldName]?.some(Boolean)
    ) {
      merged[notesFieldName] = [pageContext.existingNotes];
    }
    return merged;
  }

  const out = { ...(initialFieldValues ?? {}) };
  if (!out[titleFieldName]?.[0]) {
    out[titleFieldName] = [pageContext.title.slice(0, TITLE_MAX_LENGTH)];
  }
  return out;
}

interface DataCatalogDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  variant?: "overlay" | "popup";
  pageContext: PageContext;
  bookmarkSchema?: BookmarkSchema | null;
  autoAppliedFields?: Record<string, string[]> | null;
  /** Active scenario driving field ordering/labels/shortcuts. */
  scenario?: ScenarioConfig | null;
  tableMapping?: TableMapping | null;
  /** Precomputed autofill values for a NEW record (from background's mapping chain). */
  initialFieldValues?: Record<string, string[]> | null;
  /** True when the AI-derived fields came back with at least one value — shows the "AI-mapped" badge. */
  aiMapped?: boolean;
  /** All connected scenarios, for the Cmd/Ctrl+1-4 in-popup scenario switcher. */
  scenarios?: ScenarioConfig[];
  onSwitchScenario?: (scenario: ScenarioConfig) => void;
  /** Field names still awaiting a Gemini value — rendered with a loading spinner. */
  pendingFieldNames?: ReadonlySet<string>;
  /** Fires once the pending AI round trip resolves — merged into fieldValues without
   *  clobbering anything the user already typed into those fields in the meantime. */
  aiFieldValuesPatch?: Record<string, string[]> | null;
  /** User-configured Alt/Option shortcut overrides for the active scenario, keyed by
   *  canonical role. A role with no entry falls back to the template's default. */
  shortcutOverrides?: Record<string, string> | null;
}

export function DataCatalogDrawer({
  isOpen,
  onClose,
  variant = "overlay",
  pageContext,
  bookmarkSchema = null,
  autoAppliedFields = null,
  scenario = null,
  tableMapping = null,
  initialFieldValues = null,
  aiMapped = false,
  scenarios = [],
  onSwitchScenario,
  pendingFieldNames,
  aiFieldValuesPatch = null,
  shortcutOverrides = null,
}: DataCatalogDrawerProps) {
  // Custom scenarios have no fixed template — their field ordering/labels/shortcuts come from
  // the identity mapping computed once at connect time (mapping-engine.ts's
  // buildCustomFieldMapping), stored alongside the role→field map itself.
  const template: CustomFieldMeta =
    scenario?.scenarioType === "custom" && tableMapping?.custom
      ? tableMapping.custom
      : SCENARIO_TEMPLATES[scenario?.uiTemplate ?? "contact"];
  const roleToField: RoleToFieldMap = useMemo(
    () => tableMapping?.roleToField ?? {},
    [tableMapping]
  );

  const titleFieldName = roleToField[template.titleRole] ?? "Name";

  const primaryOrder = useMemo(
    () => template.primaryRoles.map((r) => roleToField[r]).filter((f): f is string => !!f),
    [template, roleToField]
  );
  const collapsedOrder = useMemo(
    () => template.collapsedRoles.map((r) => roleToField[r]).filter((f): f is string => !!f),
    [template, roleToField]
  );
  const fieldRowMeta = useMemo(() => {
    const out: Record<string, { label: string; shortcutCode: string }> = {};
    for (const role of [...template.primaryRoles, ...template.collapsedRoles]) {
      const fieldName = roleToField[role];
      if (!fieldName) continue;
      const base = template.roleRowMeta[role];
      const overrideCode = shortcutOverrides?.[role];
      out[fieldName] = overrideCode ? { ...base, shortcutCode: overrideCode } : base;
    }
    return out;
  }, [template, roleToField, shortcutOverrides]);
  const fieldRows = useMemo(
    () =>
      [...primaryOrder, ...collapsedOrder]
        .map((key) => ({ key, shortcutCode: fieldRowMeta[key]?.shortcutCode ?? "" }))
        .filter((r) => r.shortcutCode),
    [primaryOrder, collapsedOrder, fieldRowMeta]
  );

  const notesFieldName = useMemo(() => {
    const mapped = template.noteRole ? roleToField[template.noteRole] : undefined;
    return mapped || resolveNotesFieldNameForRecord(bookmarkSchema, pageContext.existingFields);
  }, [template, roleToField, bookmarkSchema, pageContext.existingFields]);

  const [fieldValues, setFieldValues] = useState<Record<string, string[]>>(() =>
    initFieldValues(pageContext, titleFieldName, notesFieldName, initialFieldValues)
  );
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved">("idle");
  const [saveError, setSaveError] = useState<string | null>(null);
  const isPopup = variant === "popup";
  const titleTextareaRef = useRef<HTMLTextAreaElement>(null);
  const notesTextareaRef = useRef<HTMLTextAreaElement>(null);
  const fieldEditorRef = useRef<FieldEditorHandle>(null);
  /**
   * When true, block default editable output from registered Alt/Option shortcuts (dead keys,
   * e.g. Option+E → ´ on macOS). Cleared when the shortcut key or Alt is released — Option+E
   * can emit `beforeinput` after a 0ms timeout, so suppress-until-keyup is required.
   */
  const navigationShortcutSuppressRef = useRef(false);
  const altNavSuppressCleanupRef = useRef<(() => void) | null>(null);
  /**
   * Blocks duplicate saves before React re-renders (e.g. two Cmd+Enter in a row both see
   * saveState === "idle" in the key handler closure). Cleared when the save flow finishes.
   */
  const saveInFlightRef = useRef(false);

  useEffect(() => {
    setFieldValues(
      initFieldValues(pageContext, titleFieldName, notesFieldName, initialFieldValues)
    );
    setSaveState("idle");
    setSaveError(null);
    saveInFlightRef.current = false;
  }, [pageContext, titleFieldName, notesFieldName, initialFieldValues]);

  useEffect(() => {
    if (!aiFieldValuesPatch) return;
    setFieldValues((prev) => {
      const merged = { ...prev };
      for (const [field, vals] of Object.entries(aiFieldValuesPatch)) {
        if (!merged[field]?.some(Boolean)) merged[field] = vals;
      }
      return merged;
    });
  }, [aiFieldValuesPatch]);

  const handleSave = useCallback(() => {
    if (saveInFlightRef.current) return;
    setSaveError(null);

    if (typeof chrome === "undefined" || !chrome.runtime?.sendMessage) {
      saveInFlightRef.current = true;
      setSaveState("saving");
      setTimeout(() => {
        setSaveState("saved");
        setTimeout(() => {
          setSaveState("idle");
          saveInFlightRef.current = false;
        }, 2000);
      }, 400);
      return;
    }

    const url = pageContext.browserUrl?.trim();
    if (!url) {
      setSaveError("No page URL to save.");
      return;
    }
    if (!scenario) {
      setSaveError("No scenario configured. Open Options to connect one.");
      return;
    }

    saveInFlightRef.current = true;
    setSaveState("saving");
    const message = {
      action: "saveRecordForScenario",
      scenarioId: scenario.id,
      url,
      recordId: pageContext.existingRecordId ?? null,
      fieldValues,
    };
    chrome.runtime.sendMessage(message, (response) => {
      const lastErr = chrome.runtime?.lastError;
      if (lastErr) {
        saveInFlightRef.current = false;
        setSaveState("idle");
        setSaveError(lastErr.message || "Could not reach the extension.");
        return;
      }
      if (!response?.ok) {
        saveInFlightRef.current = false;
        setSaveState("idle");
        setSaveError(
          typeof response?.error === "string"
            ? response.error
            : "Save failed."
        );
        return;
      }
      setSaveState("saved");
      setTimeout(() => {
        setSaveState("idle");
        saveInFlightRef.current = false;
      }, 2000);
    });
  }, [pageContext.browserUrl, pageContext.existingRecordId, fieldValues, scenario]);

  useEffect(() => {
    if (!isOpen) return;
    const endShortcutInputSuppressSoon = () => {
      window.setTimeout(() => {
        navigationShortcutSuppressRef.current = false;
      }, 0);
    };

    /** Hold suppress through delayed `beforeinput` / keypress until the chord is released. */
    const armAltNavigationInputSuppress = (matchCode: string) => {
      altNavSuppressCleanupRef.current?.();
      navigationShortcutSuppressRef.current = true;
      const onKeyUp = (up: KeyboardEvent) => {
        if (up.code === matchCode || !up.altKey) {
          // On macOS dead keys (e.g. Option+E → ´), the resulting `beforeinput` can land
          // after keyup. Clear suppression on the next tick so we still block insertion.
          window.setTimeout(() => {
            navigationShortcutSuppressRef.current = false;
          }, 0);
          window.removeEventListener("keyup", onKeyUp, true);
          altNavSuppressCleanupRef.current = null;
        }
      };
      window.addEventListener("keyup", onKeyUp, true);
      altNavSuppressCleanupRef.current = () => {
        window.removeEventListener("keyup", onKeyUp, true);
        navigationShortcutSuppressRef.current = false;
        altNavSuppressCleanupRef.current = null;
      };
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !isPopup) {
        onClose();
        return;
      }
      if (
        isPopup &&
        (e.metaKey || e.ctrlKey) &&
        !e.altKey &&
        !e.shiftKey &&
        e.code === "KeyW"
      ) {
        navigationShortcutSuppressRef.current = true;
        endShortcutInputSuppressSoon();
        e.preventDefault();
        e.stopPropagation();
        onClose();
        return;
      }
      if (!isPopup) return;
      if (
        (e.metaKey || e.ctrlKey) &&
        !e.altKey &&
        !e.shiftKey &&
        onSwitchScenario &&
        scenarios.length > 1 &&
        /^Digit[1-4]$/.test(e.code)
      ) {
        const idx = Number(e.code.slice(5)) - 1;
        const target = scenarios[idx];
        if (target) {
          e.preventDefault();
          e.stopPropagation();
          onSwitchScenario(target);
        }
        return;
      }
      if (
        (e.metaKey || e.ctrlKey) &&
        e.key === "Enter" &&
        !e.altKey &&
        !e.shiftKey
      ) {
        navigationShortcutSuppressRef.current = true;
        endShortcutInputSuppressSoon();
        e.preventDefault();
        e.stopPropagation();
        handleSave();
        return;
      }

      const nav = matchPopupNavigationShortcut(e, fieldRows);
      if (nav) {
        armAltNavigationInputSuppress(e.code);
        e.preventDefault();
        e.stopImmediatePropagation();
        // Ensure any previously-open field dropdown closes when navigating via shortcuts.
        fieldEditorRef.current?.closeAllDropdowns();
        switch (nav.type) {
          case "title":
            titleTextareaRef.current?.focus();
            break;
          case "extra":
            fieldEditorRef.current?.toggleExtraFieldsExpanded();
            break;
          case "field":
            fieldEditorRef.current?.focusFieldByKey(nav.fieldKey);
            break;
          case "notes":
            notesTextareaRef.current?.focus();
            break;
        }
        return;
      }
    };

    const onBeforeInput = (ev: Event) => {
      if (!isPopup || !navigationShortcutSuppressRef.current) return;
      const e = ev as InputEvent;
      const t = e.inputType ?? "";
      if (
        t === "insertFromPaste" ||
        t === "insertFromDrop" ||
        t === "insertTranspose"
      ) {
        return;
      }
      if (t.startsWith("insert")) {
        e.preventDefault();
      }
    };

    const onKeyPress = (e: KeyboardEvent) => {
      if (!isPopup || !navigationShortcutSuppressRef.current) return;
      e.preventDefault();
      e.stopImmediatePropagation();
    };

    const onCompositionStart = (ev: Event) => {
      if (!isPopup || !navigationShortcutSuppressRef.current) return;
      ev.preventDefault();
    };

    window.addEventListener("keydown", onKeyDown, true);
    if (isPopup) {
      window.addEventListener("beforeinput", onBeforeInput, true);
      window.addEventListener("keypress", onKeyPress, true);
      window.addEventListener("compositionstart", onCompositionStart, true);
    }
    return () => {
      altNavSuppressCleanupRef.current?.();
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("beforeinput", onBeforeInput, true);
      window.removeEventListener("keypress", onKeyPress, true);
      window.removeEventListener("compositionstart", onCompositionStart, true);
    };
  }, [isOpen, isPopup, onClose, handleSave, fieldRows, onSwitchScenario, scenarios]);

  const titleValue = fieldValues[titleFieldName]?.[0] ?? "";
  const notesValue = fieldValues[notesFieldName]?.[0] ?? "";

  const titleTimestampSubline = useMemo(() => {
    if (!pageContext.existingRecordId?.trim()) return null;
    return existingRecordTimestampSubline(fieldValues);
  }, [pageContext.existingRecordId, fieldValues]);

  const ScenarioIcon = SCENARIO_ICONS[scenario?.icon ?? "user-round"] ?? UserRound;

  const drawerClasses = isPopup
    ? "absolute inset-0 z-50 flex h-full min-h-0 w-full flex-col overflow-hidden rounded-none border-0 bg-card text-card-foreground shadow-none"
    : "fixed right-0 top-0 z-50 flex h-full min-h-0 w-[520px] flex-col bg-card text-card-foreground";

  const charCount = titleValue.length;

  return (
    <AnimatePresence>
      {isOpen && (
        <>
          {!isPopup && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.2 }}
              className="fixed inset-0 z-40 bg-foreground/10 backdrop-blur-sm"
              onClick={onClose}
            />
          )}

          <motion.div
            initial={isPopup ? { opacity: 0 } : { x: 520 }}
            animate={isPopup ? { opacity: 1 } : { x: 0 }}
            exit={isPopup ? { opacity: 0 } : { x: 520 }}
            transition={{ duration: 0.25, ease: DRAWER_EASE }}
            className={drawerClasses}
            style={
              isPopup
                ? undefined
                : { boxShadow: "var(--shadow-drawer)" }
            }
            role="dialog"
            aria-modal="true"
            aria-label="Save to Data Catalog"
          >
            <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
              {scenario && (
                <div
                  className="flex items-center justify-between border-b border-border-subtle px-4 py-1.5 text-[10px] font-semibold uppercase tracking-[0.14em]"
                  style={{ color: scenario.accentColor }}
                >
                  <span className="inline-flex items-center gap-1.5">
                    <ScenarioIcon size={11} strokeWidth={2} />
                    {scenario.label}
                  </span>
                  {aiMapped && (
                    <span className="inline-flex items-center gap-1 rounded-full border border-accent/40 bg-accent/10 px-2 py-0.5 text-accent normal-case tracking-normal">
                      <Sparkles size={10} />
                      AI-mapped, review
                    </span>
                  )}
                </div>
              )}
              <section className="border-b border-border-subtle px-4 py-3">
                <div className="mb-2 flex items-center justify-between">
                  <label className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                    Title
                  </label>
                  <button
                    onClick={onClose}
                    className="rounded p-0.5 text-muted-foreground transition-colors duration-100 hover:bg-muted hover:text-foreground"
                    aria-label="Close popup"
                  >
                    <X size={14} />
                  </button>
                </div>
                <div className="relative">
                  <textarea
                    ref={titleTextareaRef}
                    value={titleValue}
                    onChange={(e) =>
                      setFieldValues((prev) => ({
                        ...prev,
                        [titleFieldName]: [e.target.value.slice(0, TITLE_MAX_LENGTH)],
                      }))
                    }
                    maxLength={TITLE_MAX_LENGTH}
                    rows={2}
                    placeholder="Untitled… (Markdown supported)"
                    className="w-full resize-none rounded-lg border border-border bg-background/50 px-3 py-2.5 pr-16 text-sm font-semibold leading-snug text-foreground outline-none transition focus:border-ring focus:ring-1 focus:ring-ring/30 placeholder:text-muted-foreground"
                    style={{ fontFamily: "'Bitter', Georgia, serif", letterSpacing: "-0.02em" }}
                  />
                  <span
                    className={`pointer-events-none absolute bottom-2 right-3 font-mono text-[10px] ${
                      charCount > 100 && charCount <= TITLE_MAX_LENGTH
                        ? "text-accent"
                        : charCount > TITLE_MAX_LENGTH
                          ? "text-destructive"
                          : "text-muted-foreground"
                    }`}
                  >
                    {charCount} / {TITLE_MAX_LENGTH}
                  </span>
                </div>
                {titleTimestampSubline != null && (
                  <div className="mt-2.5 flex flex-wrap items-center gap-x-12 gap-y-1 text-[11px] leading-snug text-muted-foreground">
                    {titleTimestampSubline.discovered && (
                      <span className="inline-flex items-center gap-1.5">
                        <span className="font-semibold text-foreground/90">
                          Date Discovered:
                        </span>
                        <span className="font-mono text-foreground/85">
                          {titleTimestampSubline.discovered}
                        </span>
                      </span>
                    )}
                    {titleTimestampSubline.modified && (
                      <span className="inline-flex items-center gap-1.5">
                        <span className="font-semibold text-foreground/90">
                          Last Modified:
                        </span>
                        <span className="font-mono text-foreground/85">
                          {titleTimestampSubline.modified}
                        </span>
                      </span>
                    )}
                  </div>
                )}
              </section>

              <section className="border-b border-border-subtle px-4 py-3">
                <label className="mb-2 block text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                  Fields
                </label>
                <FieldEditor
                  ref={fieldEditorRef}
                  fieldValues={fieldValues}
                  onFieldValuesChange={setFieldValues}
                  bookmarkSchema={bookmarkSchema}
                  autoAppliedFields={autoAppliedFields}
                  primaryOrder={primaryOrder}
                  collapsedOrder={collapsedOrder}
                  fieldRowMeta={fieldRowMeta}
                  pendingFieldNames={pendingFieldNames}
                />
              </section>

              <section className="flex min-h-0 flex-1 flex-col px-4 py-3">
                <label className="mb-2 inline-flex items-center gap-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                  <MessageSquareText size={12} />
                  {notesFieldName}
                </label>
                <Textarea
                  ref={notesTextareaRef}
                  value={notesValue}
                  onChange={(e) =>
                    setFieldValues((prev) => ({
                      ...prev,
                      [notesFieldName]: [e.target.value],
                    }))
                  }
                  placeholder="Add research notes… (Markdown: links, lists, bullets)"
                  className="min-h-[80px] flex-1 resize-none rounded-lg border-border bg-background/50 text-sm shadow-none placeholder:text-muted-foreground focus:border-ring focus:ring-1 focus:ring-ring/30"
                />
                {notesValue.trim() !== "" && (
                  <div className="mt-2 max-h-[200px] overflow-y-auto rounded-lg border border-border/70 bg-muted/15 px-3 py-2">
                    <p className="mb-1 text-[9px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                      Preview
                    </p>
                    <MarkdownPreview source={notesValue} />
                  </div>
                )}
              </section>
            </div>

            <footer className="box-border flex h-[80px] w-full shrink-0 flex-col border-t border-border-subtle px-4 py-0">
              {/* Equal flex-1 spacers guarantee vertical centering inside the content box (below the border). */}
              <div className="min-h-0 flex-1" aria-hidden="true" />
              <div className="flex w-full shrink-0 items-center gap-3">
                <span
                  className={`inline-flex min-h-9 min-w-0 flex-1 items-center truncate text-xs leading-none ${
                    saveError
                      ? "text-destructive"
                      : saveState === "saved"
                        ? "text-primary"
                        : "text-muted-foreground"
                  }`}
                  title={saveError ?? undefined}
                >
                  {saveError
                    ? saveError
                    : saveState === "saving"
                      ? "Saving…"
                      : saveState === "saved"
                        ? "Saved."
                        : "Ready."}
                </span>
                <button
                  type="button"
                  onClick={handleSave}
                  disabled={saveState === "saving"}
                  className={`inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-md px-4 text-xs font-semibold leading-none transition-all duration-150 ${
                    saveState === "saved"
                      ? "bg-green-600 text-white"
                      : "bg-[#5BA5E0] text-[#0f0e0d]"
                  } disabled:cursor-not-allowed disabled:opacity-50`}
                >
                  {saveState === "saved" ? (
                    <svg
                      width="14"
                      height="14"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="3"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <polyline points="20 6 9 17 4 12" />
                    </svg>
                  ) : (
                    "Save to Airtable"
                  )}
                </button>
              </div>
              <div className="min-h-0 flex-1" aria-hidden="true" />
            </footer>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}
