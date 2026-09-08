// ── Editable field list (align with BOOKMARK_FIELD_DROPDOWN_ORDER; Title is separate in UI) ──
const EDITABLE_FIELDS = [
  'Status',
  'Next Step',
  'Tags',
  'Value To Me',
  'Author(s)',
  'Source',
  'Content Format',
  'Rank',
  'Data Elements',
  'Knowledge Category',
  'Tag Clusters',
];

// ── Fields that accept multiple values (rendered as multi-pill) ──
const MULTI_VALUE_FIELDS = [
  'Tags',
  'Author(s)',
  'Data Elements',
  'Knowledge Category',
  'Tag Clusters',
];

// ── Fields where users can create brand-new values ──
const CAN_CREATE_FIELDS = [
  'Tags',
  'Rank',
  'Author(s)',
  'Source',
  'Content Format',
];

// ── Default values applied automatically for NEW bookmarks only ──
const DEFAULT_VALUES = {
  Status: '1-Logged',
  'Next Step': '1-Apply Meta Tags',
};

// ── URL cleaning: strip query strings for these prefixes ──
const STRIP_QUERY_PREFIXES = [
  'https://docs.google.com/spreadsheets',
  'https://x.com',
  'https://twitter.com',
  'https://linkedin.com',
  'https://maven.com',
  'https://substack.com',
  'https://ycombinator.com',
];

// ── URL cleaning: strip params whose key starts with these ──
const STRIP_PARAM_PREFIXES = ['utm_'];

// ── Title hard limit ──
const TITLE_MAX_LENGTH = 120;

// In-popup shortcuts (Alt/Option+T, field rows, E toggles extra fields, N notes; Cmd/Ctrl+Enter save):
// src/lib/popup-shortcuts.ts + DataCatalogDrawer / FieldEditor.
