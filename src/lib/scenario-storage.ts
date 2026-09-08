/**
 * Typed chrome.storage.local helpers for scenarios + AI mappings. Used by the popup
 * and options page (ESM/TS). background.js is a plain, non-bundled service worker —
 * it reads/writes these same raw keys directly (see background.js's storage helpers)
 * and must keep shapes in sync with the types below.
 */
import type { ScenarioType, UiTemplate, RoleToFieldMap, CustomFieldMeta } from "./mapping-engine";

export interface ScenarioAirtableConnection {
  baseId: string;
  baseName?: string;
  tableId: string;
  tableName: string;
}

export interface ScenarioConfig {
  id: string;
  label: string;
  icon: string;
  accentColor: string;
  scenarioType: ScenarioType;
  uiTemplate: UiTemplate;
  airtable: ScenarioAirtableConnection;
  createdAt: string;
}

export interface TableMapping {
  roleToField: RoleToFieldMap;
  mappedAt: string;
  model?: string;
  /** Custom-table scenarios only: the field-ordering/labeling data a fixed ScenarioTemplate
   *  would otherwise provide (see mapping-engine.ts's buildCustomFieldMapping). */
  custom?: CustomFieldMeta;
}

const KEYS = {
  airtablePat: "airtablePat",
  scenarios: "scenarios",
  activeScenarioId: "activeScenarioId",
  lastUsedScenarioId: "lastUsedScenarioId",
  scenarioHostnameHistory: "scenarioHostnameHistory",
} as const;

function tableMappingKey(baseId: string, tableId: string): string {
  return `tableMapping:${baseId}:${tableId}`;
}

function scenarioShortcutsKey(scenarioId: string): string {
  return `scenarioShortcuts:${scenarioId}`;
}

function storageGet<T>(key: string): Promise<T | undefined> {
  return new Promise((resolve) => {
    chrome.storage.local.get([key], (data) => resolve(data[key] as T | undefined));
  });
}

function storageSet(key: string, value: unknown): Promise<void> {
  return new Promise((resolve) => {
    chrome.storage.local.set({ [key]: value }, () => resolve());
  });
}

export async function getScenarios(): Promise<ScenarioConfig[]> {
  return (await storageGet<ScenarioConfig[]>(KEYS.scenarios)) ?? [];
}

export async function saveScenario(cfg: ScenarioConfig): Promise<void> {
  const existing = await getScenarios();
  const next = existing.filter((s) => s.id !== cfg.id);
  next.push(cfg);
  await storageSet(KEYS.scenarios, next);
}

export async function deleteScenario(id: string): Promise<void> {
  const existing = await getScenarios();
  await storageSet(
    KEYS.scenarios,
    existing.filter((s) => s.id !== id)
  );
}

export async function getActiveScenarioId(): Promise<string | null> {
  return (await storageGet<string>(KEYS.activeScenarioId)) ?? null;
}

export async function setActiveScenarioId(id: string): Promise<void> {
  await storageSet(KEYS.activeScenarioId, id);
  await storageSet(KEYS.lastUsedScenarioId, id);
}

export async function getLastUsedScenarioId(): Promise<string | null> {
  return (await storageGet<string>(KEYS.lastUsedScenarioId)) ?? null;
}

export async function getAirtablePat(): Promise<string | null> {
  return (await storageGet<string>(KEYS.airtablePat)) ?? null;
}

export async function setAirtablePat(pat: string): Promise<void> {
  await storageSet(KEYS.airtablePat, pat);
}

export async function getTableMapping(
  baseId: string,
  tableId: string
): Promise<TableMapping | null> {
  return (await storageGet<TableMapping>(tableMappingKey(baseId, tableId))) ?? null;
}

export async function setTableMapping(
  baseId: string,
  tableId: string,
  mapping: TableMapping
): Promise<void> {
  await storageSet(tableMappingKey(baseId, tableId), mapping);
}

/** Which scenario was last used to save on a given hostname — drives quick-save's
 *  auto-detect-by-domain, without caching any AI output (there's nothing to go stale). */
export async function getScenarioHostnameHistory(): Promise<Record<string, string>> {
  return (await storageGet<Record<string, string>>(KEYS.scenarioHostnameHistory)) ?? {};
}

export async function recordScenarioForHostname(hostname: string, scenarioId: string): Promise<void> {
  const history = await getScenarioHostnameHistory();
  history[hostname] = scenarioId;
  await storageSet(KEYS.scenarioHostnameHistory, history);
}

/** User-configured Alt/Option shortcut overrides for a scenario, keyed by canonical role
 *  (not Airtable field name, so they survive re-mapping the table's columns). A role with
 *  no entry here falls back to its template's default `roleRowMeta[role].shortcutCode`. */
export type ScenarioShortcutMap = Record<string, string>;

export async function getScenarioShortcuts(scenarioId: string): Promise<ScenarioShortcutMap> {
  return (await storageGet<ScenarioShortcutMap>(scenarioShortcutsKey(scenarioId))) ?? {};
}

export async function setScenarioShortcuts(
  scenarioId: string,
  shortcuts: ScenarioShortcutMap
): Promise<void> {
  await storageSet(scenarioShortcutsKey(scenarioId), shortcuts);
}
