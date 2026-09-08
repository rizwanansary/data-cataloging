import { useCallback, useEffect, useState } from "react";
import { DataCatalogDrawer } from "@/components/DataCatalogDrawer";
import { pageContextForExtension, type PageContext } from "@/lib/page-context";
import type { BookmarkSchema } from "@/lib/bookmark-schema";
import type { PageSignals } from "@/lib/mapping-engine";
import {
  getScenarios,
  getScenarioShortcuts,
  setActiveScenarioId,
  type ScenarioConfig,
  type TableMapping,
} from "@/lib/scenario-storage";

function dataCatalogDebugLocalTime(): string {
  const d = new Date();
  const p = (n: number, w = 2) => String(n).padStart(w, "0");
  return (
    `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T` +
    `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`
  );
}

type ExtensionBootstrap = {
  pageContext: PageContext;
  bookmarkSchema: BookmarkSchema | null;
  autoAppliedFields: Record<string, string[]> | null;
  scenario: ScenarioConfig | null;
  tableMapping: TableMapping | null;
  fieldValues: Record<string, string[]> | null;
  /** Roles a preseeded rule didn't cover — resolved in a second, non-blocking round trip. */
  pendingAiRoles: string[];
  /** Raw page signals from the first round trip, reused for the second so content.js doesn't rerun. */
  signals: PageSignals | null;
  bootstrapError: string | null;
};

function loadExtensionBootstrap(): Promise<ExtensionBootstrap> {
  return new Promise((resolve) => {
    const finishFallback = () => {
      resolve({
        pageContext: pageContextForExtension(
          "https://www.linkedin.com/in/example/",
          "Data Catalog (local preview)",
          null,
          "Link"
        ),
        bookmarkSchema: null,
        autoAppliedFields: null,
        scenario: null,
        tableMapping: null,
        fieldValues: null,
        pendingAiRoles: [],
        signals: null,
        bootstrapError: null,
      });
    };

    if (typeof chrome === "undefined" || !chrome.storage?.local) {
      finishFallback();
      return;
    }

    chrome.storage.local.get(
      ["lastActiveUrl", "lastActiveTitle", "activeScenarioId"],
      (data) => {
        if (chrome.runtime?.lastError) {
          finishFallback();
          return;
        }

        const url = String(data.lastActiveUrl || "");
        const title = String(data.lastActiveTitle || "");
        const scenarioId = data.activeScenarioId ? String(data.activeScenarioId) : null;

        if (!url || !chrome.runtime?.sendMessage) {
          finishFallback();
          return;
        }

        chrome.runtime.sendMessage(
          { action: "prepareRecordForScenario", scenarioId, url, title },
          (response) => {
            if (chrome.runtime?.lastError || !response?.ok) {
              const bootstrapError =
                chrome.runtime?.lastError?.message ||
                (typeof response?.error === "string" ? response.error : "Could not load this scenario.");
              chrome.storage.local.get(
                ["existingRecord", "bookmarkSchema"],
                (fallback) => {
                  const record = fallback.existingRecord as
                    | { id?: string; fields: Record<string, unknown> }
                    | null
                    | undefined;
                  const schema =
                    (fallback.bookmarkSchema as BookmarkSchema | undefined) ??
                    null;
                  resolve({
                    pageContext: pageContextForExtension(
                      url,
                      title,
                      record ?? null,
                      "Link"
                    ),
                    bookmarkSchema: schema,
                    autoAppliedFields: null,
                    scenario: null,
                    tableMapping: null,
                    fieldValues: null,
                    pendingAiRoles: [],
                    signals: null,
                    bootstrapError,
                  });
                }
              );
              return;
            }

            const urlField = response.tableMapping?.roleToField?.url || "Link";
            const cleanedUrl =
              typeof response.cleanedUrl === "string" && response.cleanedUrl.trim()
                ? response.cleanedUrl
                : url;

            resolve({
              pageContext: pageContextForExtension(
                cleanedUrl,
                title,
                response.existingRecord ?? null,
                urlField
              ),
              bookmarkSchema: response.schema ?? null,
              autoAppliedFields: null,
              scenario: response.scenario ?? null,
              tableMapping: response.tableMapping ?? null,
              fieldValues: response.fieldValues ?? null,
              pendingAiRoles: response.pendingAiRoles ?? [],
              signals: response.signals ?? null,
              bootstrapError: null,
            });
          }
        );
      }
    );
  });
}

export function ExtensionPopupApp() {
  const [ctx, setCtx] = useState<PageContext | null>(null);
  const [bookmarkSchema, setBookmarkSchema] = useState<BookmarkSchema | null>(null);
  const [autoAppliedFields, setAutoAppliedFields] = useState<Record<string, string[]> | null>(null);
  const [scenario, setScenario] = useState<ScenarioConfig | null>(null);
  const [tableMapping, setTableMapping] = useState<TableMapping | null>(null);
  const [initialFieldValues, setInitialFieldValues] = useState<Record<string, string[]> | null>(null);
  const [aiMapped, setAiMapped] = useState(false);
  const [scenarios, setScenarios] = useState<ScenarioConfig[]>([]);
  const [bootstrapError, setBootstrapError] = useState<string | null>(null);
  const [pendingFieldNames, setPendingFieldNames] = useState<Set<string>>(new Set());
  const [aiFieldValuesPatch, setAiFieldValuesPatch] = useState<Record<string, string[]> | null>(null);
  const [shortcutOverrides, setShortcutOverrides] = useState<Record<string, string> | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);

  const runBootstrap = useCallback(() => {
    setCtx(null);
    setAiFieldValuesPatch(null);
    setPendingFieldNames(new Set());
    setShortcutOverrides(null);
    setAiError(null);
    loadExtensionBootstrap().then((result) => {
      if (typeof console !== "undefined") {
        console.log("[DataCatalog:debug]", dataCatalogDebugLocalTime(), "extension", "popup.contextLoaded", {
          browserUrl: result.pageContext.browserUrl,
          titleLength: result.pageContext.title?.length ?? 0,
          hasExistingRecord: !!result.pageContext.existingFields,
          schemaFieldCount: result.bookmarkSchema?.fields?.length ?? 0,
          scenarioId: result.scenario?.id ?? null,
          pendingAiRoleCount: result.pendingAiRoles.length,
        });
      }
      setBookmarkSchema(result.bookmarkSchema);
      setAutoAppliedFields(result.autoAppliedFields);
      setScenario(result.scenario);
      setTableMapping(result.tableMapping);
      setInitialFieldValues(result.fieldValues);
      setAiMapped(false);
      setBootstrapError(result.bootstrapError);
      setCtx(result.pageContext);

      if (result.scenario && typeof chrome !== "undefined" && chrome.storage?.local) {
        getScenarioShortcuts(result.scenario.id).then(setShortcutOverrides);
      }

      if (
        result.scenario &&
        result.pendingAiRoles.length &&
        result.signals &&
        typeof chrome !== "undefined" &&
        chrome.runtime?.sendMessage
      ) {
        const pendingFields = new Set(
          result.pendingAiRoles
            .map((role) => result.tableMapping?.roleToField?.[role])
            .filter((f): f is string => !!f)
        );
        setPendingFieldNames(pendingFields);

        chrome.runtime.sendMessage(
          {
            action: "resolveAiFieldValues",
            scenarioId: result.scenario.id,
            url: result.pageContext.browserUrl,
            signals: result.signals,
            roles: result.pendingAiRoles,
            // So Gemini can be told which of these are closed-choice select fields — see
            // background.js's buildFieldSchemaByRole.
            schema: result.bookmarkSchema,
          },
          (aiResponse) => {
            setPendingFieldNames(new Set());
            const lastErr = chrome.runtime?.lastError;
            if (lastErr || !aiResponse?.ok) {
              // Autofill failing (e.g. the Gemini API key hitting its daily quota) previously
              // failed silently — the spinner just cleared with nothing filled and no
              // indication why. Surface it instead of guessing why fields stayed blank.
              setAiError(
                lastErr?.message ||
                  (typeof aiResponse?.error === "string" ? aiResponse.error : "Autofill request failed.")
              );
              return;
            }
            setAiFieldValuesPatch(aiResponse.fieldValues ?? null);
            setAiMapped(!!aiResponse.aiMapped);
          }
        );
      }
    });
  }, []);

  useEffect(() => {
    runBootstrap();
    if (typeof chrome !== "undefined" && chrome.storage?.local) {
      getScenarios().then(setScenarios);
    }
  }, [runBootstrap]);

  const handleSwitchScenario = useCallback(
    (targetScenario: ScenarioConfig) => {
      if (targetScenario.id === scenario?.id) return;
      setActiveScenarioId(targetScenario.id).then(runBootstrap);
    },
    [scenario?.id, runBootstrap]
  );

  if (!ctx) {
    return (
      <div className="relative flex h-full w-full items-center justify-center bg-card text-sm text-muted-foreground">
        Loading…
      </div>
    );
  }

  return (
    <div className="relative flex h-full w-full min-h-0 min-w-0 flex-col overflow-hidden bg-card text-card-foreground">
      {bootstrapError && (
        <div className="shrink-0 border-b border-destructive/40 bg-destructive/10 px-4 py-2 text-xs text-destructive">
          Couldn't load your connected scenario: {bootstrapError}
        </div>
      )}
      {aiError && (
        <div className="shrink-0 border-b border-amber-500/40 bg-amber-500/10 px-4 py-2 text-xs text-amber-600 dark:text-amber-400">
          Autofill unavailable, fill these fields yourself: {aiError}
        </div>
      )}
      <div className="relative min-h-0 flex-1">
        <DataCatalogDrawer
          isOpen
          onClose={() => {
            window.close();
          }}
          variant="popup"
          pageContext={ctx}
          bookmarkSchema={bookmarkSchema}
          autoAppliedFields={autoAppliedFields}
          scenario={scenario}
          tableMapping={tableMapping}
          initialFieldValues={initialFieldValues}
          aiMapped={aiMapped}
          scenarios={scenarios}
          onSwitchScenario={handleSwitchScenario}
          pendingFieldNames={pendingFieldNames}
          aiFieldValuesPatch={aiFieldValuesPatch}
          shortcutOverrides={shortcutOverrides}
        />
      </div>
    </div>
  );
}
