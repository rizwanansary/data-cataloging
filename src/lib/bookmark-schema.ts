/**
 * Shapes from Airtable Meta API (table definition) cached as bookmarkSchema in chrome.storage.local.
 *
 * Per-scenario field ordering/labels/shortcuts live in `mapping-engine.ts`'s
 * `SCENARIO_TEMPLATES`. This file keeps only the schema-driven utilities
 * below, which are reusable across every scenario's Airtable table.
 */
export function bookmarkFieldShortcutLetter(shortcutCode: string): string {
  return shortcutCode.replace(/^Key/, "");
}

export const NOTES_FIELD_CANDIDATES = [
  "Comments",
  "Comment",
  "Notes",
  "Note",
  "Description",
] as const;

export type BookmarkSchemaChoice = {
  id?: string;
  name: string;
  color?: string;
};

export type BookmarkSchemaField = {
  name: string;
  type: string;
  options?: {
    choices?: BookmarkSchemaChoice[];
  };
};

export type BookmarkSchema = {
  id?: string;
  name?: string;
  fields?: BookmarkSchemaField[];
};

export type UiFieldChoice = { name: string; color: string };

/** Airtable single/multi select color tokens → hex (approximate UI colors). */
const AIRTABLE_SELECT_HEX: Record<string, string> = {
  blueBright: "#2D7FF9",
  cyanBright: "#18BFFF",
  tealBright: "#20D5D2",
  greenBright: "#20C933",
  yellowBright: "#FCCC0A",
  orangeBright: "#FF6F2C",
  redBright: "#F54A45",
  pinkBright: "#FF08C2",
  purpleBright: "#9B59F5",
  grayBright: "#666666",
  blueDark1: "#2750AE",
  cyanDark1: "#0B76B7",
  tealDark1: "#0F797D",
  greenDark1: "#1D7F4E",
  yellowDark1: "#B87503",
  orangeDark1: "#D74D26",
  redDark1: "#C22532",
  pinkDark1: "#C71385",
  purpleDark1: "#6B1FAD",
  grayDark1: "#444444",
  blueLight1: "#5D8FFF",
  cyanLight1: "#4DCFFF",
  tealLight1: "#4EE8E5",
  greenLight1: "#4DDC67",
  yellowLight1: "#FDDD48",
  orangeLight1: "#FF8C5C",
  redLight1: "#F76A6E",
  pinkLight1: "#FF52CF",
  purpleLight1: "#B580FF",
  grayLight1: "#9B9B9B",
  blueLight2: "#B2D9FF",
  cyanLight2: "#B2F5FF",
  tealLight2: "#B2FFF5",
  greenLight2: "#BBF7D1",
  yellowLight2: "#FDEF9A",
  orangeLight2: "#FFD1B8",
  redLight2: "#FDC8CB",
  pinkLight2: "#FFB8E8",
  purpleLight2: "#E0C9FF",
  grayLight2: "#DDDDDD",
};

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const sat = s / 100;
  const light = l / 100;
  const c = (1 - Math.abs(2 * light - 1)) * sat;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = light - c / 2;
  let r = 0;
  let g = 0;
  let b = 0;
  if (h < 60) {
    r = c;
    g = x;
  } else if (h < 120) {
    r = x;
    g = c;
  } else if (h < 180) {
    g = c;
    b = x;
  } else if (h < 240) {
    g = x;
    b = c;
  } else if (h < 300) {
    r = x;
    b = c;
  } else {
    r = c;
    b = x;
  }
  return [
    Math.round((r + m) * 255),
    Math.round((g + m) * 255),
    Math.round((b + m) * 255),
  ];
}

function rgbToHex(r: number, g: number, b: number): string {
  return `#${[r, g, b]
    .map((x) => x.toString(16).padStart(2, "0"))
    .join("")}`;
}

function hashStringToHex(input: string): string {
  let h = 5381;
  for (let i = 0; i < input.length; i++) {
    h = (h * 33) ^ input.charCodeAt(i);
  }
  const hue = Math.abs(h) % 360;
  const sat = 42 + (Math.abs(h >> 5) % 18);
  const light = 38 + (Math.abs(h >> 10) % 14);
  const [r, g, b] = hslToRgb(hue, sat, light);
  return rgbToHex(r, g, b);
}

function choiceSwatchHex(choice: BookmarkSchemaChoice): string {
  const token = choice.color?.trim();
  if (token && AIRTABLE_SELECT_HEX[token]) {
    return AIRTABLE_SELECT_HEX[token];
  }
  if (token) {
    return hashStringToHex(`${token}:${choice.name}`);
  }
  return hashStringToHex(choice.name);
}

const SELECT_TYPES = new Set(["singleSelect", "multipleSelects"]);

const NUMERIC_TYPES = new Set([
  "number",
  "percent",
  "currency",
  "rating",
  "duration",
  "autoNumber",
]);

const MULTILINE_TEXT_TYPES = new Set(["multilineText", "richText"]);

const CHECKBOX_TYPES = new Set(["checkbox"]);

const MULTI_CELL_TYPES = new Set([
  "multipleSelects",
  "multipleCollaborators",
  "multipleRecordLinks",
]);

/** How the field editor should collect input for this column. */
export type EditorUiMode =
  | "presetSelect"
  | "numeric"
  | "textSingle"
  | "textMultiline"
  | "checkbox";

export function getSchemaField(
  schema: BookmarkSchema | null | undefined,
  fieldName: string
): BookmarkSchemaField | undefined {
  return schema?.fields?.find((f) => f.name === fieldName);
}

/**
 * Notes / comments column: prefer a name that exists on the table schema.
 */
export function resolveNotesFieldName(
  schema: BookmarkSchema | null | undefined
): string {
  if (!schema?.fields?.length) return "Comments";
  for (const name of NOTES_FIELD_CANDIDATES) {
    if (schema.fields.some((f) => f.name === name)) return name;
  }
  return "Comments";
}

/**
 * Which notes column to edit when loading an existing row (actual field name on the record).
 */
export function resolveNotesFieldNameForRecord(
  schema: BookmarkSchema | null | undefined,
  existingFields: Record<string, string[]> | undefined
): string {
  if (existingFields) {
    for (const name of NOTES_FIELD_CANDIDATES) {
      const v = existingFields[name];
      if (v?.length && v.some((s) => String(s).trim())) return name;
    }
  }
  return resolveNotesFieldName(schema);
}

export function getEditorUiMode(
  schema: BookmarkSchema | null | undefined,
  fieldName: string
): EditorUiMode {
  if (fieldName === "Rank" && !schema?.fields?.length) {
    return "numeric";
  }

  const field = getSchemaField(schema, fieldName);

  if (!field) {
    if (fieldName === "Title") return "textSingle";
    if (
      fieldName === "Comments" ||
      (NOTES_FIELD_CANDIDATES as readonly string[]).includes(fieldName)
    ) {
      return "textMultiline";
    }
    if (fieldName === "Rank") return "numeric";
    return "presetSelect";
  }

  if (SELECT_TYPES.has(field.type)) return "presetSelect";
  if (NUMERIC_TYPES.has(field.type)) return "numeric";
  if (CHECKBOX_TYPES.has(field.type)) return "checkbox";
  if (MULTILINE_TEXT_TYPES.has(field.type)) return "textMultiline";

  return "textSingle";
}

export function isMultiValueFromSchema(
  schema: BookmarkSchema | null | undefined,
  fieldName: string
): boolean {
  if (!schema?.fields?.length) {
    return fieldName === "Tags" || fieldName === "Organizations";
  }
  const field = getSchemaField(schema, fieldName);
  if (!field) return false;
  return MULTI_CELL_TYPES.has(field.type);
}

export function allowsCreatingValues(
  schema: BookmarkSchema | null | undefined,
  fieldName: string
): boolean {
  const mode = getEditorUiMode(schema, fieldName);
  if (mode === "checkbox") return false;
  if (mode === "numeric" || mode === "textSingle" || mode === "textMultiline") {
    return true;
  }
  if (mode === "presetSelect") {
    const field = getSchemaField(schema, fieldName);
    if (!field) {
      return (
        fieldName === "Tags" ||
        fieldName === "Comments" ||
        fieldName === "Source"
      );
    }
    if (field.type === "multipleSelects") return true;
    if (field.type === "singleSelect" && fieldName === "Source") return true;
    return false;
  }
  return false;
}

/**
 * Returns UI choices for a field from the cached Airtable table schema, or [] if unknown / not a select.
 */
export function fieldChoicesFromSchema(
  schema: BookmarkSchema | null | undefined,
  fieldName: string
): UiFieldChoice[] {
  if (!schema?.fields?.length) return [];
  const field = schema.fields.find((f) => f.name === fieldName);
  if (!field || !SELECT_TYPES.has(field.type)) return [];
  const raw = field.options?.choices;
  if (!raw?.length) return [];
  return raw.map((c) => ({
    name: c.name,
    color: choiceSwatchHex(c),
  }));
}

/**
 * Editor options: use Meta API choices when the table schema is known; never mix in mock values for a real field.
 */
export function choicesForEditorField(
  schema: BookmarkSchema | null | undefined,
  fieldName: string,
  mockChoices: UiFieldChoice[]
): UiFieldChoice[] {
  const fromMeta = fieldChoicesFromSchema(schema, fieldName);
  if (fromMeta.length > 0) return fromMeta;
  if (schema?.fields?.some((f) => f.name === fieldName)) return [];
  return mockChoices;
}
