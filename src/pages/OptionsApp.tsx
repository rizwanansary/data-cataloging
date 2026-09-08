import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  SCENARIO_TEMPLATES,
  buildCustomFieldMapping,
  type UiTemplate,
  type ScenarioType,
  type CustomFieldMeta,
} from "@/lib/mapping-engine";
import { bookmarkFieldShortcutLetter } from "@/lib/bookmark-schema";
import { RESERVED_FIELD_SHORTCUT_CODES } from "@/lib/popup-shortcuts";
import {
  getScenarios,
  saveScenario,
  deleteScenario,
  getAirtablePat,
  setAirtablePat,
  setTableMapping,
  getTableMapping,
  setActiveScenarioId,
  getScenarioShortcuts,
  setScenarioShortcuts,
  type ScenarioConfig,
} from "@/lib/scenario-storage";

type WizardStep = "pat" | "base" | "table" | "import";
type ImportMode = "schema" | "template-schema";

interface AirtableBaseSummary {
  id: string;
  name: string;
  permissionLevel: string;
}

interface AirtableFieldMeta {
  id?: string;
  name: string;
  type: string;
  options?: { choices?: { name: string }[] };
}

interface AirtableTableSummary {
  id: string;
  name: string;
  primaryFieldId?: string;
  fields: AirtableFieldMeta[];
}

function sendMessage<T>(message: Record<string, unknown>): Promise<T> {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(message, (response) => {
      const err = chrome.runtime?.lastError;
      if (err) {
        reject(new Error(err.message));
        return;
      }
      if (!response?.ok) {
        reject(new Error(response?.error || "Request failed"));
        return;
      }
      resolve(response as T);
    });
  });
}

const TEMPLATE_OPTIONS: { value: UiTemplate; description: string }[] = [
  { value: "contact", description: "LinkedIn prospecting: name, organizations, pipeline stage…" },
];

function builtInScenarioId(uiTemplate: UiTemplate): string {
  return `builtin-${uiTemplate}`;
}

const MODIFIER_ONLY_CODES = new Set([
  "AltLeft",
  "AltRight",
  "ControlLeft",
  "ControlRight",
  "ShiftLeft",
  "ShiftRight",
  "MetaLeft",
  "MetaRight",
  "CapsLock",
  "Tab",
]);

/**
 * Per-scenario keyboard shortcut editor: pick a field, press the desired Option/Alt+key
 * combo, confirm what was captured, save. Shortcuts are stored per canonical role (not
 * Airtable field name) so they survive re-mapping a table's columns later.
 */
function ShortcutsCard({ scenarios }: { scenarios: ScenarioConfig[] }) {
  const [scenarioId, setScenarioId] = useState("");
  const [roleToField, setRoleToField] = useState<Record<string, string>>({});
  const [customMeta, setCustomMeta] = useState<CustomFieldMeta | null>(null);
  const [shortcuts, setShortcuts] = useState<Record<string, string>>({});
  const [recordingRole, setRecordingRole] = useState<string | null>(null);
  const [captured, setCaptured] = useState<string | null>(null);
  const [captureError, setCaptureError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!scenarios.some((s) => s.id === scenarioId)) {
      setScenarioId(scenarios[0]?.id ?? "");
    }
  }, [scenarios, scenarioId]);

  const scenario = scenarios.find((s) => s.id === scenarioId) ?? null;

  useEffect(() => {
    if (!scenario) return;
    setRecordingRole(null);
    setCaptured(null);
    setCaptureError(null);
    (async () => {
      const [savedShortcuts, mapping] = await Promise.all([
        getScenarioShortcuts(scenario.id),
        getTableMapping(scenario.airtable.baseId, scenario.airtable.tableId),
      ]);
      setShortcuts(savedShortcuts);
      setRoleToField(mapping?.roleToField ?? {});
      setCustomMeta(scenario.scenarioType === "custom" ? mapping?.custom ?? null : null);
    })();
  }, [scenario]);

  useEffect(() => {
    if (!recordingRole) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (MODIFIER_ONLY_CODES.has(e.code)) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.code === "Escape") {
        setRecordingRole(null);
        return;
      }
      if (!e.altKey || e.shiftKey || e.ctrlKey || e.metaKey) {
        setCaptureError("Hold only the Alt key and press a letter.");
        return;
      }
      if (!/^Key[A-Z]$/.test(e.code)) {
        setCaptureError("Choose a letter key (A–Z).");
        return;
      }
      if (RESERVED_FIELD_SHORTCUT_CODES.has(e.code)) {
        setCaptureError(
          `Alt + ${bookmarkFieldShortcutLetter(e.code)} is reserved (Title/Notes/Extra fields).`
        );
        return;
      }
      setCaptured(e.code);
      setCaptureError(null);
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [recordingRole]);

  async function saveCaptured() {
    if (!scenario || !recordingRole || !captured) return;
    setBusy(true);
    const next = { ...shortcuts };
    // A code can only belong to one field at a time — reassigning it here frees it from
    // wherever it was before, rather than leaving two rows silently pointing at the same key.
    for (const r of Object.keys(next)) {
      if (r !== recordingRole && next[r] === captured) delete next[r];
    }
    next[recordingRole] = captured;
    await setScenarioShortcuts(scenario.id, next);
    setShortcuts(next);
    setRecordingRole(null);
    setCaptured(null);
    setBusy(false);
  }

  async function resetRole(role: string) {
    if (!scenario) return;
    const next = { ...shortcuts };
    delete next[role];
    await setScenarioShortcuts(scenario.id, next);
    setShortcuts(next);
  }

  if (!scenario) return null;

  const template: CustomFieldMeta =
    scenario.scenarioType === "custom" && customMeta ? customMeta : SCENARIO_TEMPLATES[scenario.uiTemplate];
  const roles = [...template.primaryRoles, ...template.collapsedRoles].filter((r) => roleToField[r]);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Keyboard shortcuts</CardTitle>
        <CardDescription>
          Alt + a letter jumps straight to a field while the popup is open (Option on a Mac).
          Pick a scenario, select a field, then press the combo you want.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {scenarios.length > 1 && (
          <div className="space-y-1.5">
            <Label>Scenario</Label>
            <select
              value={scenarioId}
              onChange={(e) => setScenarioId(e.target.value)}
              className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
            >
              {scenarios.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
          </div>
        )}
        <div className="space-y-1.5">
          {roles.map((role) => {
            const currentCode = shortcuts[role] ?? template.roleRowMeta[role]?.shortcutCode ?? "";
            const isRecording = recordingRole === role;
            return (
              <div
                key={role}
                className={`flex items-center justify-between gap-3 rounded-md border px-3 py-2 text-sm transition-colors ${
                  isRecording ? "border-accent bg-accent/10" : "border-border"
                }`}
              >
                <span className="font-medium">{template.roleRowMeta[role]?.label ?? role}</span>
                <div className="flex items-center gap-2">
                  {isRecording ? (
                    <>
                      <span
                        className={`font-mono text-xs ${captureError ? "text-destructive" : "text-muted-foreground"}`}
                      >
                        {captured
                          ? `Alt + ${bookmarkFieldShortcutLetter(captured)}`
                          : (captureError ?? "Press Alt + a letter…")}
                      </span>
                      {captured && (
                        <Button size="sm" onClick={saveCaptured} disabled={busy}>
                          Save
                        </Button>
                      )}
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          setRecordingRole(null);
                          setCaptured(null);
                          setCaptureError(null);
                        }}
                      >
                        Cancel
                      </Button>
                    </>
                  ) : (
                    <>
                      <span className="rounded border border-border bg-muted/30 px-2 py-0.5 font-mono text-xs">
                        {currentCode ? `Alt + ${bookmarkFieldShortcutLetter(currentCode)}` : "—"}
                      </span>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          setRecordingRole(role);
                          setCaptured(null);
                          setCaptureError(null);
                        }}
                      >
                        Record
                      </Button>
                      {shortcuts[role] && (
                        <Button variant="ghost" size="sm" onClick={() => resetRole(role)}>
                          Reset
                        </Button>
                      )}
                    </>
                  )}
                </div>
              </div>
            );
          })}
          {roles.length === 0 && (
            <p className="text-sm text-muted-foreground">No mapped fields yet for this scenario.</p>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

function StepBadge({ n, active, done }: { n: number; active: boolean; done: boolean }) {
  return (
    <span
      className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full font-mono text-[11px] font-semibold ${
        done
          ? "bg-primary text-primary-foreground"
          : active
            ? "border border-accent text-accent"
            : "border border-border text-muted-foreground"
      }`}
    >
      {done ? "✓" : n}
    </span>
  );
}

export function OptionsApp() {
  const [step, setStep] = useState<WizardStep>("pat");
  // Whether the connect wizard is showing at all. Starts open (nothing connected yet); once at
  // least one scenario exists, it collapses to a single "+ Connect another table" button and
  // only reopens when that's clicked — so there's never more than one of those buttons on screen.
  const [wizardOpen, setWizardOpen] = useState(true);
  const [pat, setPat] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [bases, setBases] = useState<AirtableBaseSummary[]>([]);
  const [selectedBaseId, setSelectedBaseId] = useState("");

  const [tables, setTables] = useState<AirtableTableSummary[]>([]);
  const [selectedTableId, setSelectedTableId] = useState("");

  const [importMode, setImportMode] = useState<ImportMode | null>(null);
  const [templateChoice, setTemplateChoice] = useState<UiTemplate | null>(null);

  const [scenarios, setScenarios] = useState<ScenarioConfig[]>([]);

  useEffect(() => {
    (async () => {
      const [savedPat, savedScenarios] = await Promise.all([getAirtablePat(), getScenarios()]);
      if (savedPat) setPat(savedPat);
      setScenarios(savedScenarios);
      if (savedScenarios.length > 0) setWizardOpen(false);
    })();
  }, []);

  const selectedBase = bases.find((b) => b.id === selectedBaseId) ?? null;
  const selectedTable = tables.find((t) => t.id === selectedTableId) ?? null;

  async function handleTestConnection() {
    setError(null);
    setBusy(true);
    try {
      const trimmed = pat.trim();
      if (!trimmed) throw new Error("Enter a Personal Access Token first.");
      const resp = await sendMessage<{ bases: AirtableBaseSummary[] }>({
        action: "listAirtableBases",
        pat: trimmed,
      });
      await setAirtablePat(trimmed);
      setBases(resp.bases);
      setStep("base");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function handlePickBase(baseId: string) {
    setSelectedBaseId(baseId);
    setSelectedTableId("");
    setError(null);
    setBusy(true);
    try {
      const resp = await sendMessage<{ tables: AirtableTableSummary[] }>({
        action: "listAirtableTables",
        pat,
        baseId,
      });
      setTables(resp.tables);
      setStep("table");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  function handlePickTable(tableId: string) {
    setSelectedTableId(tableId);
    setImportMode(null);
    setTemplateChoice(null);
    setStep("import");
  }

  /** Shared save path for both import modes: write the scenario config + its table mapping,
   *  make it active, refresh the connected list, and collapse the wizard back to idle. */
  async function persistScenario(args: {
    id: string;
    label: string;
    icon: string;
    accentColor: string;
    scenarioType: ScenarioType;
    uiTemplate: UiTemplate;
    roleToField: Record<string, string>;
    custom?: CustomFieldMeta;
    model: string;
  }) {
    if (!selectedTable) return;
    const cfg: ScenarioConfig = {
      id: args.id,
      label: args.label,
      icon: args.icon,
      accentColor: args.accentColor,
      scenarioType: args.scenarioType,
      uiTemplate: args.uiTemplate,
      airtable: {
        baseId: selectedBaseId,
        baseName: selectedBase?.name,
        tableId: selectedTable.id,
        tableName: selectedTable.name,
      },
      createdAt: new Date().toISOString(),
    };

    await saveScenario(cfg);
    await setTableMapping(selectedBaseId, selectedTable.id, {
      roleToField: args.roleToField,
      mappedAt: new Date().toISOString(),
      model: args.model,
      custom: args.custom,
    });
    // Make the scenario you just connected the one quick-save/curation-mode use next,
    // instead of silently falling back to whatever was active before.
    await setActiveScenarioId(cfg.id);

    setScenarios(await getScenarios());
    setWizardOpen(false);
  }

  /**
   * "Import UI fields from Schema" → every writable field on the table passes through as its
   * own role (mapping-engine.ts's buildCustomFieldMapping), no Gemini call.
   * "Import UI fields from Template + Schema" → provisions the chosen template's own columns
   * (creating any that don't already exist, reusing ones that do already exist in the schema by
   * name — that reuse is the "+ Schema" part). Nothing else already on the table gets pulled in;
   * a template scenario only ever shows its own fixed field set, same as before this existed.
   */
  async function handleImportFields() {
    if (!selectedTable || !importMode) return;
    if (importMode === "template-schema" && !templateChoice) return;
    setError(null);
    setBusy(true);
    try {
      if (importMode === "schema") {
        const { roleToField, custom } = buildCustomFieldMapping(selectedTable.fields, selectedTable.primaryFieldId);
        await persistScenario({
          id: crypto.randomUUID(),
          label: selectedTable.name,
          icon: "layout-grid",
          accentColor: "#8B7FD6",
          scenarioType: "custom",
          // Unused for custom scenarios — field ordering/labels come from tableMapping.custom
          // instead of a fixed SCENARIO_TEMPLATES entry (see DataCatalogDrawer/background.js).
          uiTemplate: "contact",
          roleToField,
          custom,
          model: "identity",
        });
      } else {
        const template = SCENARIO_TEMPLATES[templateChoice!];
        const ensureResp = await sendMessage<{ uiTemplate: UiTemplate; roleToField: Record<string, string> }>({
          action: "ensureScenarioFields",
          pat,
          baseId: selectedBaseId,
          tableId: selectedTable.id,
          uiTemplate: templateChoice,
        });
        await persistScenario({
          id: builtInScenarioId(templateChoice!),
          label: template.label,
          icon: template.icon,
          accentColor: template.accentColor,
          scenarioType: templateChoice!,
          uiTemplate: templateChoice!,
          roleToField: ensureResp.roleToField,
          model: "provisioned",
        });
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  function startNewScenario() {
    setSelectedTableId("");
    setTables([]);
    setImportMode(null);
    setTemplateChoice(null);
    setError(null);
    setStep(bases.length ? "base" : "pat");
    setWizardOpen(true);
  }

  async function handleDeleteScenario(id: string) {
    await deleteScenario(id);
    setScenarios(await getScenarios());
  }

  const stepOrder: WizardStep[] = ["pat", "base", "table", "import"];
  const stepIndex = stepOrder.indexOf(step);

  return (
    <div className="min-h-screen bg-background px-6 py-10 text-foreground">
      <div className="mx-auto flex max-w-3xl flex-col gap-8">
        <header>
          <h1 className="text-2xl font-semibold" style={{ fontFamily: "'Bitter', Georgia, serif" }}>
            Data Catalog Settings
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Connect an Airtable base and choose what fields show up in the extension.
          </p>
        </header>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Scenarios</CardTitle>
            <CardDescription>
              {wizardOpen
                ? "Connect a table, then choose how its fields get imported."
                : "Active on quick-save and curation-mode."}
            </CardDescription>
            {wizardOpen && (
              <div className="flex items-center gap-2 pt-1">
                {stepOrder.map((s, i) => (
                  <StepBadge key={s} n={i + 1} active={i === stepIndex} done={i < stepIndex} />
                ))}
              </div>
            )}
          </CardHeader>
          <CardContent className="space-y-5">
            {error && (
              <p className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
                {error}
              </p>
            )}

            {scenarios.length > 0 && (
              <div className="space-y-2">
                {scenarios.map((s) => (
                  <div
                    key={s.id}
                    className="flex items-center justify-between rounded-md border border-border bg-muted/20 px-3 py-2 text-sm"
                  >
                    <div>
                      <span className="font-medium">{s.label}</span>{" "}
                      <span className="text-muted-foreground">— {s.airtable.tableName}</span>
                    </div>
                    <Button variant="ghost" size="sm" onClick={() => handleDeleteScenario(s.id)}>
                      Remove
                    </Button>
                  </div>
                ))}
              </div>
            )}

            {!wizardOpen && (
              <>
                <Button variant="outline" size="sm" onClick={startNewScenario}>
                  + Connect another table
                </Button>
                <div className="rounded-md border border-border/60 bg-muted/15 px-3 py-3 text-xs leading-relaxed text-muted-foreground">
                  <p className="mb-1.5 font-semibold text-foreground/80">How autofill works</p>
                  <p>
                    When you open the popup on a page, Data Catalog first tries deterministic
                    rules for LinkedIn — free, instant, no AI involved. Whatever those don't cover
                    gets sent to Gemini along with the page's title, meta tags, structured data,
                    and visible text, and Gemini fills in only the fields it can confidently read
                    off the page. For any dropdown/select field, Gemini is told the table's exact
                    list of choices, so it never invents a new option. Fields that are your own
                    judgment call — stage, priority, personal notes, follow-up dates — are always
                    left blank for you to fill in yourself; nothing is guessed for those.
                  </p>
                </div>
              </>
            )}

            {wizardOpen && step === "pat" && (
              <div className="space-y-3">
                <Label htmlFor="pat">Airtable Personal Access Token</Label>
                <Input
                  id="pat"
                  type="password"
                  autoComplete="off"
                  placeholder="pat..."
                  value={pat}
                  onChange={(e) => setPat(e.target.value)}
                />
                <p className="text-xs text-muted-foreground">
                  Create one at airtable.com/create/tokens with data.records:read/write and
                  schema.bases:read scopes on the bases you want to connect.
                </p>
                <Button onClick={handleTestConnection} disabled={busy}>
                  {busy ? "Connecting…" : "Connect"}
                </Button>
              </div>
            )}

            {wizardOpen && step === "base" && (
              <div className="space-y-3">
                <Label>Choose a base</Label>
                <div className="space-y-1.5">
                  {bases.map((b) => (
                    <button
                      key={b.id}
                      type="button"
                      onClick={() => handlePickBase(b.id)}
                      disabled={busy}
                      className={`block w-full rounded-md border px-3 py-2 text-left text-sm transition-colors ${
                        selectedBaseId === b.id
                          ? "border-accent bg-accent/10"
                          : "border-border hover:bg-muted/40"
                      }`}
                    >
                      {b.name}
                    </button>
                  ))}
                  {bases.length === 0 && (
                    <p className="text-sm text-muted-foreground">No bases found for this token.</p>
                  )}
                </div>
              </div>
            )}

            {wizardOpen && step === "table" && (
              <div className="space-y-3">
                <Label>Choose a table in {selectedBase?.name}</Label>
                <div className="space-y-1.5">
                  {tables.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => handlePickTable(t.id)}
                      className={`block w-full rounded-md border px-3 py-2 text-left text-sm transition-colors ${
                        selectedTableId === t.id
                          ? "border-accent bg-accent/10"
                          : "border-border hover:bg-muted/40"
                      }`}
                    >
                      {t.name}{" "}
                      <span className="text-muted-foreground">({t.fields.length} fields)</span>
                    </button>
                  ))}
                </div>
                <Button variant="ghost" size="sm" onClick={() => setStep("base")}>
                  ← Back
                </Button>
              </div>
            )}

            {wizardOpen && step === "import" && (
              <div className="space-y-3">
                <Label>Import the fields that will show up in the extension UI.</Label>
                <RadioGroup
                  value={importMode ?? ""}
                  onValueChange={(v) => {
                    const next = v as ImportMode;
                    setImportMode(next);
                    if (next === "schema") setTemplateChoice(null);
                  }}
                  className="space-y-2"
                >
                  <label
                    className={`flex cursor-pointer items-start gap-3 rounded-md border px-3 py-2.5 text-sm transition-colors ${
                      importMode === "schema" ? "border-accent bg-accent/10" : "border-border hover:bg-muted/40"
                    }`}
                  >
                    <RadioGroupItem value="schema" className="mt-0.5" />
                    <span>
                      <span className="block font-medium">Import UI fields from Schema</span>
                      <span className="block text-xs text-muted-foreground">
                        Every field already on {selectedTable?.name} loads as-is — no template,
                        nothing else added.
                      </span>
                    </span>
                  </label>

                  <div
                    className={`rounded-md border transition-colors ${
                      importMode === "template-schema"
                        ? "border-accent bg-accent/10"
                        : "border-border hover:bg-muted/40"
                    }`}
                  >
                    <label className="flex cursor-pointer items-start gap-3 px-3 py-2.5 text-sm">
                      <RadioGroupItem value="template-schema" className="mt-0.5" />
                      <span>
                        <span className="block font-medium">Import UI fields from Template + Schema</span>
                        <span className="block text-xs text-muted-foreground">
                          Pick a template below — only its own predefined fields show up.
                        </span>
                      </span>
                    </label>
                    {importMode === "template-schema" && (
                      <div className="space-y-1.5 border-t border-border/60 px-3 py-3">
                        <p className="text-xs text-muted-foreground">
                          Templates are predefined field sets. Selecting one creates any of its
                          columns that don't already exist on the table, and reuses ones that do
                          (matched by name) — nothing existing is removed or overwritten, but
                          other unrelated fields already on the table won't show up here either.
                        </p>
                        {TEMPLATE_OPTIONS.map((opt) => (
                          <button
                            key={opt.value}
                            type="button"
                            onClick={() => setTemplateChoice(opt.value)}
                            className={`block w-full rounded-md border px-3 py-2 text-left text-sm transition-colors ${
                              templateChoice === opt.value
                                ? "border-accent bg-accent/10"
                                : "border-border hover:bg-muted/40"
                            }`}
                          >
                            <span className="block font-medium">{SCENARIO_TEMPLATES[opt.value].label}</span>
                            <span className="block text-xs text-muted-foreground">{opt.description}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </RadioGroup>
                <div className="flex gap-2">
                  <Button variant="ghost" size="sm" onClick={() => setStep("table")}>
                    ← Back
                  </Button>
                  <Button
                    onClick={handleImportFields}
                    disabled={busy || !importMode || (importMode === "template-schema" && !templateChoice)}
                  >
                    {busy ? "Setting up…" : "Continue"}
                  </Button>
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        {scenarios.length > 0 && <ShortcutsCard scenarios={scenarios} />}
      </div>
    </div>
  );
}
