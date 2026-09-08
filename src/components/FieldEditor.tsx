import {
  useState,
  useCallback,
  useRef,
  useEffect,
  useMemo,
  forwardRef,
  useImperativeHandle,
} from "react";
import { flushSync } from "react-dom";
import { motion, AnimatePresence } from "framer-motion";
import { LayoutGrid, BadgePlus, X, Zap, Loader2 } from "lucide-react";
import { Textarea } from "@/components/ui/textarea";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  bookmarkFieldShortcutLetter,
  choicesForEditorField,
  getEditorUiMode,
  isMultiValueFromSchema,
  allowsCreatingValues,
  type BookmarkSchema,
} from "@/lib/bookmark-schema";
import type { FieldRowMeta } from "@/lib/mapping-engine";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { MarkdownPreview } from "@/components/MarkdownPreview";

const EMPTY_VALUES: string[] = [];
const EMPTY_MOCK_CHOICES: Record<string, { name: string; color: string }[]> = {};
const EMPTY_PENDING_SET: ReadonlySet<string> = new Set();

function contrastText(hex: string): string {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return r * 0.299 + g * 0.587 + b * 0.114 > 160 ? "#1a1918" : "#fff";
}

interface FieldEditorProps {
  fieldValues: Record<string, string[]>;
  onFieldValuesChange: (values: Record<string, string[]>) => void;
  bookmarkSchema?: BookmarkSchema | null;
  autoAppliedFields?: Record<string, string[]> | null;
  /** Active scenario's field ordering — actual Airtable field names, always visible. */
  primaryOrder: readonly string[];
  /** Active scenario's field ordering — collapsed under "+N more fields". */
  collapsedOrder: readonly string[];
  /** Label + shortcut per Airtable field name. */
  fieldRowMeta: Record<string, FieldRowMeta>;
  /** Field names still awaiting a Gemini value (the "prepare" response returned fast with
   *  everything except these — a second round trip fills them in). Shows a spinner. */
  pendingFieldNames?: ReadonlySet<string>;
}

export interface FieldEditorHandle {
  focusFieldByKey: (fieldKey: string) => void;
  toggleExtraFieldsExpanded: () => void;
  closeAllDropdowns: () => void;
}

const EXTRA_FIELDS_PANEL_ID = "data-catalog-extra-bookmark-fields";

type RowProps = {
  fieldKey: string;
  fieldValues: Record<string, string[]>;
  onFieldValuesChange: (values: Record<string, string[]>) => void;
  bookmarkSchema: BookmarkSchema | null;
  isAutoApplied: boolean;
  isPending: boolean;
  registerFocusTarget: (el: HTMLElement | null) => void;
  activePresetDropdownKey: string | null;
  openPresetDropdownForField: (key: string) => void;
  closePresetDropdownIfField: (key: string) => void;
  closeAllPresetDropdowns: () => void;
  rowMeta: FieldRowMeta;
  mockChoices: Record<string, { name: string; color: string }[]>;
};

function FieldValueRow({
  fieldKey,
  fieldValues,
  onFieldValuesChange,
  bookmarkSchema,
  isAutoApplied,
  isPending,
  registerFocusTarget,
  activePresetDropdownKey,
  openPresetDropdownForField,
  closePresetDropdownIfField,
  closeAllPresetDropdowns,
  rowMeta,
  mockChoices,
}: RowProps) {
  const label = rowMeta.label;
  const shortLetter = bookmarkFieldShortcutLetter(rowMeta.shortcutCode);

  const [query, setQuery] = useState("");
  const [highlightIdx, setHighlightIdx] = useState(-1);
  const [showError, setShowError] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  const editorMode = useMemo(
    () => getEditorUiMode(bookmarkSchema, fieldKey),
    [bookmarkSchema, fieldKey]
  );
  const isMulti = useMemo(
    () => isMultiValueFromSchema(bookmarkSchema, fieldKey),
    [bookmarkSchema, fieldKey]
  );
  const canCreate = useMemo(
    () => allowsCreatingValues(bookmarkSchema, fieldKey),
    [bookmarkSchema, fieldKey]
  );
  const choices = useMemo(
    () =>
      choicesForEditorField(
        bookmarkSchema,
        fieldKey,
        mockChoices[fieldKey] ?? []
      ),
    [bookmarkSchema, fieldKey, mockChoices]
  );

  const currentValues = fieldValues[fieldKey] ?? EMPTY_VALUES;

  const isPresetSelect = editorMode === "presetSelect";
  const isNumeric = editorMode === "numeric";
  const isMultiline = editorMode === "textMultiline";
  const isCheckbox = editorMode === "checkbox";
  const isTextSingle = editorMode === "textSingle";

  const showAll = isPresetSelect && choices.length > 0;

  const baseAvailable = useMemo(
    () =>
      isPresetSelect
        ? choices.filter((c) => !currentValues.includes(c.name))
        : [],
    [isPresetSelect, choices, currentValues]
  );

  const filtered = useMemo(() => {
    if (!isPresetSelect) return [];
    if (!query.trim()) {
      return baseAvailable.length > 0
        ? [...baseAvailable].sort((a, b) => a.name.localeCompare(b.name))
        : [];
    }
    const q = query.toLowerCase();
    if (showAll) {
      return [...baseAvailable].sort((a, b) => {
        const aMatch = a.name.toLowerCase().includes(q);
        const bMatch = b.name.toLowerCase().includes(q);
        if (aMatch && !bMatch) return -1;
        if (!aMatch && bMatch) return 1;
        const aStarts = a.name.toLowerCase().startsWith(q);
        const bStarts = b.name.toLowerCase().startsWith(q);
        if (aStarts && !bStarts) return -1;
        if (!aStarts && bStarts) return 1;
        return 0;
      });
    }
    return baseAvailable.filter((c) => c.name.toLowerCase().includes(q));
  }, [isPresetSelect, query, showAll, baseAvailable]);

  const isDropdownOpen =
    activePresetDropdownKey === fieldKey &&
    isPresetSelect &&
    filtered.length > 0;

  const selectValue = useCallback(
    (value: string) => {
      const updated = { ...fieldValues };
      if (!updated[fieldKey]) updated[fieldKey] = [];

      if (!updated[fieldKey].includes(value)) {
        if (isMulti) {
          updated[fieldKey] = [...updated[fieldKey], value];
        } else {
          updated[fieldKey] = [value];
        }
      }
      onFieldValuesChange(updated);
      setQuery("");
      setShowError(false);
      closePresetDropdownIfField(fieldKey);
      setHighlightIdx(-1);
    },
    [fieldValues, fieldKey, isMulti, onFieldValuesChange, closePresetDropdownIfField]
  );

  const removeValue = useCallback(
    (value: string) => {
      const updated = { ...fieldValues };
      updated[fieldKey] = (updated[fieldKey] || []).filter((v) => v !== value);
      onFieldValuesChange(updated);
    },
    [fieldValues, fieldKey, onFieldValuesChange]
  );

  const setMultilineValue = useCallback(
    (text: string) => {
      onFieldValuesChange({
        ...fieldValues,
        [fieldKey]: [text],
      });
    },
    [fieldValues, fieldKey, onFieldValuesChange]
  );

  const setCheckboxValue = useCallback(
    (checked: boolean) => {
      onFieldValuesChange({
        ...fieldValues,
        [fieldKey]: [checked ? "true" : "false"],
      });
    },
    [fieldValues, fieldKey, onFieldValuesChange]
  );

  const setTextValue = useCallback(
    (text: string) => {
      onFieldValuesChange({
        ...fieldValues,
        [fieldKey]: text ? [text] : [],
      });
    },
    [fieldValues, fieldKey, onFieldValuesChange]
  );

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (isMultiline) return;

    const removeLastTagKey =
      e.key === "Backspace" || e.key === "Delete";
    if (
      removeLastTagKey &&
      !query.trim() &&
      currentValues.length > 0
    ) {
      e.preventDefault();
      removeValue(currentValues[currentValues.length - 1]!);
      return;
    }

    if (e.key === "ArrowDown" && filtered.length) {
      e.preventDefault();
      openPresetDropdownForField(fieldKey);
      setHighlightIdx((i) => Math.min(i + 1, filtered.length - 1));
    } else if (e.key === "ArrowUp" && filtered.length) {
      e.preventDefault();
      openPresetDropdownForField(fieldKey);
      setHighlightIdx((i) => Math.max(i - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();

      if (isPresetSelect) {
        if (highlightIdx >= 0 && filtered[highlightIdx]) {
          selectValue(filtered[highlightIdx]!.name);
          return;
        }

        const raw = query.trim();
        if (!raw) return;

        const match = choices.find(
          (c) => c.name.toLowerCase() === raw.toLowerCase()
        );
        if (match) {
          selectValue(match.name);
          return;
        }

        if (canCreate) selectValue(raw);
        else setShowError(true);
      }
    } else if (e.key === "Escape") {
      closeAllPresetDropdowns();
    }
  };

  useEffect(() => {
    if (!isPresetSelect) {
      closePresetDropdownIfField(fieldKey);
      setHighlightIdx(-1);
    }
  }, [isPresetSelect, fieldKey, closePresetDropdownIfField]);

  useEffect(() => {
    if (
      activePresetDropdownKey === fieldKey &&
      isPresetSelect &&
      filtered.length === 0
    ) {
      closePresetDropdownIfField(fieldKey);
    }
  }, [
    activePresetDropdownKey,
    fieldKey,
    isPresetSelect,
    filtered.length,
    closePresetDropdownIfField,
  ]);

  useEffect(() => {
    if (activePresetDropdownKey !== fieldKey) {
      setHighlightIdx(-1);
    }
  }, [activePresetDropdownKey, fieldKey]);

  useEffect(() => {
    if (!isPresetSelect) return;
    setHighlightIdx(-1);
  }, [isPresetSelect, query]);

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (
        listRef.current &&
        !listRef.current.contains(e.target as Node) &&
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        closeAllPresetDropdowns();
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [closeAllPresetDropdowns]);

  const multilineText = currentValues[0] ?? "";
  const checkboxChecked = currentValues[0] === "true";

  const bindInputFocus = useCallback(
    (el: HTMLInputElement | null) => {
      inputRef.current = el;
      registerFocusTarget(el);
    },
    [registerFocusTarget]
  );

  const bindCheckboxFocus = useCallback(
    (el: HTMLInputElement | null) => {
      registerFocusTarget(el);
    },
    [registerFocusTarget]
  );

  const bindMultilineFocus = useCallback(
    (el: HTMLTextAreaElement | null) => {
      registerFocusTarget(el);
    },
    [registerFocusTarget]
  );

  const capabilityIconClass = (active: boolean) =>
    `inline-flex h-[14px] w-[14px] shrink-0 cursor-default items-center justify-center rounded border transition-all duration-150 ${
      active
        ? "border-accent/50 bg-accent/15 text-accent"
        : "border-border/60 bg-muted/30 text-muted-foreground opacity-50"
    }`;

  const multiTooltip = isMulti
    ? "Multiple values are allowed."
    : "Only one value can be set for this field.";

  const createTooltip = canCreate
    ? "New values are allowed."
    : "Only existing values can be set for this field.";

  return (
    <div className="flex flex-wrap items-center gap-1 sm:flex-nowrap sm:gap-1.5">
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-[0.16rem] sm:flex-nowrap sm:gap-[0.24rem]">
        <label className="flex w-[128px] shrink-0 items-center gap-1.5 font-mono text-[11px] font-medium leading-snug text-foreground sm:w-[148px]">
          <span>
            {label}{" "}
            <span className="text-muted-foreground">({shortLetter})</span>
          </span>
          {isPending && (
            <Loader2
              size={11}
              className="shrink-0 animate-spin text-accent"
              aria-label="Waiting on AI-derived value"
            />
          )}
        </label>

        <div className="min-w-0 flex-1">
          {isCheckbox ? (
            <label className="flex cursor-pointer items-center gap-2 py-1.5 font-mono text-xs text-foreground">
              <input
                ref={bindCheckboxFocus}
                type="checkbox"
                checked={checkboxChecked}
                onChange={(e) => setCheckboxValue(e.target.checked)}
                className="h-4 w-4 rounded border-border"
              />
              Enabled
            </label>
          ) : isMultiline ? (
            <div className="space-y-2">
              <Textarea
                ref={bindMultilineFocus}
                value={multilineText}
                onChange={(e) => setMultilineValue(e.target.value)}
                placeholder="Type notes… (Markdown: links, lists, bullets)"
                className="min-h-[72px] resize-y rounded-md border-border bg-background/50 font-mono text-xs shadow-none placeholder:text-muted-foreground focus-visible:ring-1 focus-visible:ring-ring/30"
              />
              {multilineText.trim() !== "" && (
                <div className="max-h-[160px] overflow-y-auto rounded-md border border-border/70 bg-muted/15 px-2 py-1.5">
                  <p className="mb-1 text-[9px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                    Preview
                  </p>
                  <MarkdownPreview source={multilineText} />
                </div>
              )}
            </div>
          ) : isTextSingle || isNumeric ? (
            // A plain single-value field (Location, Brand, a url-type field like Source, a
            // numeric field like Price/Rating…) edits in place like a normal text/number box —
            // not the chip/pill picker below, which is for fields that hold a set of discrete
            // values (tags, select options).
            <div className="space-y-2">
              <input
                ref={bindInputFocus}
                type="text"
                inputMode={isNumeric ? "numeric" : "text"}
                value={currentValues[0] ?? ""}
                onChange={(e) =>
                  setTextValue(isNumeric ? e.target.value.replace(/[^0-9.-]/g, "") : e.target.value)
                }
                placeholder={isNumeric ? "Enter a number…" : "Type a value… (Markdown ok)"}
                className="w-full rounded-md border border-border bg-background/50 px-2 py-1.5 font-mono text-xs text-foreground outline-none transition focus:border-ring focus:ring-1 focus:ring-ring/30 placeholder:text-muted-foreground"
                autoComplete="off"
              />
              {isTextSingle && currentValues[0]?.trim() !== "" && (
                <div className="max-h-[140px] overflow-y-auto rounded-md border border-border/70 bg-muted/15 px-2 py-1.5">
                  <p className="mb-1 text-[9px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                    Preview
                  </p>
                  <MarkdownPreview source={currentValues[0]!} />
                </div>
              )}
            </div>
          ) : (
            <>
            <div className="relative">
            <div
              ref={containerRef}
              className="flex min-h-[36px] w-full flex-wrap items-center gap-1.5 rounded-md border border-border bg-background/50 px-2 py-1.5 outline-none transition focus-within:border-ring focus-within:ring-1 focus-within:ring-ring/30"
              onMouseDown={(e) => {
                if (e.target === containerRef.current) {
                  e.preventDefault();
                  inputRef.current?.focus();
                }
              }}
            >
              <AnimatePresence mode="popLayout">
                {currentValues.map((v) => {
                  const choice = choices.find((c) => c.name === v);
                  const bg = choice?.color || "#c9922a";
                  const fg = contrastText(bg);
                  return (
                    <motion.span
                      key={v}
                      layout
                      initial={{ opacity: 0, scale: 0.85 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={{ opacity: 0, scale: 0.85 }}
                      transition={{ duration: 0.12 }}
                      className="inline-flex max-w-full items-center gap-0.5 rounded-full px-2 py-0.5 font-mono text-[11px] font-medium"
                      style={{ background: bg, color: fg }}
                    >
                      <span className="truncate">{v}</span>
                      <button
                        type="button"
                        aria-label={`Remove ${v}`}
                        onClick={() => removeValue(v)}
                        onKeyDown={(ev) => {
                          if (
                            ev.key === "Backspace" ||
                            ev.key === "Delete"
                          ) {
                            ev.preventDefault();
                            ev.stopPropagation();
                            removeValue(v);
                          }
                        }}
                        className="ml-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full transition-colors duration-100"
                        style={{ background: "rgba(0,0,0,0.2)" }}
                      >
                        <X size={10} />
                      </button>
                    </motion.span>
                  );
                })}
              </AnimatePresence>
              <input
                ref={bindInputFocus}
                type="text"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setShowError(false);
                  // Input often stays focused after picking a preset; onFocus does not run again,
                  // so we must re-attach the active dropdown key when the query changes (typing/paste).
                  if (isPresetSelect) {
                    openPresetDropdownForField(fieldKey);
                  }
                }}
                onFocus={() => {
                  if (isPresetSelect && baseAvailable.length > 0) {
                    openPresetDropdownForField(fieldKey);
                  }
                }}
                onBlur={(e) => {
                  if (!isPresetSelect) return;
                  const next = e.relatedTarget as Node | null;
                  if (
                    next &&
                    (listRef.current?.contains(next) ||
                      containerRef.current?.contains(next))
                  ) {
                    return;
                  }
                  closePresetDropdownIfField(fieldKey);
                }}
                onKeyDown={handleKeyDown}
                className="min-w-[8rem] flex-1 border-0 bg-transparent py-0.5 font-mono text-xs text-foreground outline-none placeholder:text-muted-foreground"
                autoComplete="off"
              />
            </div>

            {isDropdownOpen && (
              <div
                ref={listRef}
                className="absolute left-0 right-0 top-[calc(100%+4px)] z-50 max-h-[calc(2.25rem*10)] overflow-y-auto rounded-md border border-border bg-card shadow-lg"
                onMouseDown={(e) => e.preventDefault()}
              >
                {filtered.map((c, i) => (
                  <button
                    key={c.name}
                    type="button"
                    className={`flex w-full items-center gap-2 px-3 py-2 text-left font-mono text-xs transition-colors duration-75 ${
                      i === highlightIdx ? "bg-accent/10" : "hover:bg-muted"
                    }`}
                    onClick={() => selectValue(c.name)}
                    onMouseEnter={() => setHighlightIdx(i)}
                  >
                    <span
                      className="h-2.5 w-2.5 flex-shrink-0 rounded-sm"
                      style={{ background: c.color }}
                    />
                    <span className="text-foreground">{c.name}</span>
                  </button>
                ))}
              </div>
            )}

            {showError && (
              <p className="mt-1 text-[11px] text-destructive">
                New values cannot be added to this field.
              </p>
            )}
          </div>
            </>
        )}
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-1">
        <Tooltip>
          <TooltipTrigger asChild>
            <span
              className={capabilityIconClass(isMulti)}
              aria-label={multiTooltip}
            >
              <LayoutGrid size={10} strokeWidth={1.75} aria-hidden />
            </span>
          </TooltipTrigger>
          <TooltipContent side="top" className="max-w-[240px] text-xs leading-snug">
            {multiTooltip}
          </TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <span
              className={capabilityIconClass(canCreate)}
              aria-label={createTooltip}
            >
              <BadgePlus size={10} strokeWidth={1.75} aria-hidden />
            </span>
          </TooltipTrigger>
          <TooltipContent side="top" className="max-w-[240px] text-xs leading-snug">
            {createTooltip}
          </TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <span
              className={capabilityIconClass(isAutoApplied)}
              aria-label={
                isAutoApplied
                  ? "Field was auto filled based on rules."
                  : "This field has to be set manually."
              }
            >
              <Zap size={10} strokeWidth={1.75} aria-hidden className="shrink-0" />
            </span>
          </TooltipTrigger>
          <TooltipContent side="top" className="max-w-[240px] text-xs leading-snug">
            {isAutoApplied
              ? "Field was auto filled based on rules."
              : "This field has to be set manually."}
          </TooltipContent>
        </Tooltip>
      </div>
    </div>
  );
}

function arraysMatch(a: string[] | undefined, b: string[] | undefined): boolean {
  if (!a || !b) return false;
  if (a.length !== b.length) return false;
  const sortedA = [...a].sort();
  const sortedB = [...b].sort();
  return sortedA.every((v, i) => v === sortedB[i]);
}

export const FieldEditor = forwardRef<FieldEditorHandle, FieldEditorProps>(
  function FieldEditor(
    {
      fieldValues,
      onFieldValuesChange,
      bookmarkSchema = null,
      autoAppliedFields = null,
      primaryOrder,
      collapsedOrder,
      fieldRowMeta,
      pendingFieldNames = EMPTY_PENDING_SET,
    },
    ref
  ) {
    const [extraFieldsOpen, setExtraFieldsOpen] = useState(false);
    const [activePresetDropdownKey, setActivePresetDropdownKey] = useState<
      string | null
    >(null);
    const fieldEditorRootRef = useRef<HTMLDivElement>(null);
    const focusTargets = useRef<Record<string, HTMLElement | null>>({});

    const dropdownOrder = useMemo(
      () => [...primaryOrder, ...collapsedOrder],
      [primaryOrder, collapsedOrder]
    );
    const collapsedFieldKeySet = useMemo(() => new Set(collapsedOrder), [collapsedOrder]);
    const extraFieldsCount = collapsedOrder.length;

    const openPresetDropdownForField = useCallback((key: string) => {
      setActivePresetDropdownKey(key);
    }, []);

    const closePresetDropdownIfField = useCallback((key: string) => {
      setActivePresetDropdownKey((k) => (k === key ? null : k));
    }, []);

    const closeAllPresetDropdowns = useCallback(() => {
      setActivePresetDropdownKey(null);
    }, []);

    useEffect(() => {
      const onFocusIn = (e: FocusEvent) => {
        const t = e.target as Node | null;
        if (!t || !fieldEditorRootRef.current?.contains(t)) {
          closeAllPresetDropdowns();
        }
      };
      document.addEventListener("focusin", onFocusIn, true);
      return () => document.removeEventListener("focusin", onFocusIn, true);
    }, [closeAllPresetDropdowns]);

    const registries = useMemo(() => {
      const out: Record<string, (el: HTMLElement | null) => void> = {};
      for (const key of dropdownOrder) {
        const k = key;
        out[k] = (el) => {
          if (el) focusTargets.current[k] = el;
          else delete focusTargets.current[k];
        };
      }
      return out;
    }, [dropdownOrder]);

    useImperativeHandle(
      ref,
      () => ({
        focusFieldByKey: (fieldKey: string) => {
          flushSync(() => {
            setActivePresetDropdownKey(null);
            if (collapsedFieldKeySet.has(fieldKey)) {
              setExtraFieldsOpen(true);
            }
          });
          focusTargets.current[fieldKey]?.focus();
        },
        toggleExtraFieldsExpanded: () => {
          flushSync(() => {
            setActivePresetDropdownKey(null);
          });
          setExtraFieldsOpen((o) => !o);
        },
        closeAllDropdowns: () => {
          flushSync(() => {
            setActivePresetDropdownKey(null);
          });
        },
      }),
      [collapsedFieldKeySet]
    );

    const renderRow = (fieldKey: string) => {
      const autoVals = autoAppliedFields?.[fieldKey];
      const currentVals = fieldValues[fieldKey];
      const isAuto = !!autoVals && arraysMatch(autoVals, currentVals);
      const rowMeta = fieldRowMeta[fieldKey] ?? { label: fieldKey, shortcutCode: "" };
      const isPending = pendingFieldNames.has(fieldKey) && !currentVals?.some(Boolean);

      return (
        <FieldValueRow
          key={fieldKey}
          fieldKey={fieldKey}
          fieldValues={fieldValues}
          onFieldValuesChange={onFieldValuesChange}
          bookmarkSchema={bookmarkSchema}
          isAutoApplied={isAuto}
          isPending={isPending}
          registerFocusTarget={registries[fieldKey]!}
          activePresetDropdownKey={activePresetDropdownKey}
          openPresetDropdownForField={openPresetDropdownForField}
          closePresetDropdownIfField={closePresetDropdownIfField}
          closeAllPresetDropdowns={closeAllPresetDropdowns}
          rowMeta={rowMeta}
          mockChoices={EMPTY_MOCK_CHOICES}
        />
      );
    };

    return (
      <TooltipProvider delayDuration={250}>
        <Collapsible open={extraFieldsOpen} onOpenChange={setExtraFieldsOpen}>
          <div ref={fieldEditorRootRef} className="space-y-3">
            {primaryOrder.map((fieldKey) => renderRow(fieldKey))}
            {extraFieldsCount > 0 && (
              <>
                <CollapsibleTrigger asChild>
                  <button
                    type="button"
                    id={`${EXTRA_FIELDS_PANEL_ID}-trigger`}
                    aria-controls={EXTRA_FIELDS_PANEL_ID}
                    title="Alt/Option+E to toggle"
                    className="text-left text-sm font-medium text-primary underline decoration-primary/40 underline-offset-2 transition-colors hover:text-accent hover:decoration-accent"
                  >
                    {extraFieldsOpen
                      ? `Hide ${extraFieldsCount} fields (E)`
                      : `+ ${extraFieldsCount} more fields (E)`}
                  </button>
                </CollapsibleTrigger>
                <CollapsibleContent
                  id={EXTRA_FIELDS_PANEL_ID}
                  role="region"
                  aria-labelledby={`${EXTRA_FIELDS_PANEL_ID}-trigger`}
                  className="space-y-3 data-[state=closed]:hidden"
                >
                  {collapsedOrder.map((fieldKey) => renderRow(fieldKey))}
                </CollapsibleContent>
              </>
            )}
          </div>
        </Collapsible>
      </TooltipProvider>
    );
  }
);

FieldEditor.displayName = "FieldEditor";
