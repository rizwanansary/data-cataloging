# Data Catalog — Chrome extension

Structured, one-click cataloging to Airtable — with AI-assisted field mapping and autofill via
Gemini. Two supported scenarios:

- **Networking** — LinkedIn prospecting: name, organizations, location, industry, pipeline stage…
- **Custom table** — any Airtable table. Every column loads as-is (no mapping step); Gemini
  decides per-visit which fields it can confidently fill from the page and leaves the rest for
  you.

Connecting the built-in Networking scenario ("Template + Schema") provisions its predefined
columns onto the table — reusing any that already exist there by name, creating only what's
missing — and shows just that fixed field set; it never pulls in other, unrelated columns
already on the table. Only a Custom table ("Schema" import) shows every column as-is.

## Architecture

```
extension/                    Chrome MV3 extension (this repo's root)
├── manifest.json             MV3 manifest — permissions, options page
├── background.js             Service worker: scenario resolution, autofill orchestration,
│                              Airtable read/write, all chrome.runtime message handlers
├── content.js                Injected script: page-signal extraction (OG/meta/JSON-LD/text),
│                              DOM selector/table-label resolution for preseeded rules
├── src/
│   ├── pages/ExtensionPopupApp.tsx    Popup UI bootstrap (two-phase: fast preseeded values,
│   │                                   then a second non-blocking round trip for AI-derived ones)
│   ├── pages/OptionsApp.tsx           Options tab: PAT → base → table → import fields → save
│   ├── components/DataCatalogDrawer.tsx  The save/edit drawer (popup + in-page overlay variants)
│   ├── components/FieldEditor.tsx     Schema-driven field rows (select/checkbox/numeric/text)
│   └── lib/mapping-engine.ts          Framework-free core: Contact scenario template, canonical
│                                       roles, LinkedIn domain rule, custom-table identity
│                                       mapping — also bundled standalone (via esbuild) as
│                                       mapping-engine.js for background.js's
│                                       `DataCatalogMappingEngine` global
└── mapping-engine.js, data-catalog-debug.js
                               Build artifacts / static files loaded by the service worker
                               (regenerate mapping-engine.js with `npm run build:mapping-engine`).

api/                          Vercel serverless backend (Node/TypeScript)
├── airtable/index.ts         action: "bases" | "tables" | "ensure-fields"
├── gemini/index.ts           action: "page-extract" — direct page → role-value extraction
├── records/index.ts          action: "prepare" | "save" — per-scenario table read/write
└── _lib/                     Airtable REST helpers, Gemini client, URL cleaning, auth
```

## What lives where

- **A "scenario"** is a saved (base + table + import mode) tuple in `chrome.storage.local`. Two
  kinds:
  - `scenarioType: "contact"` — the built-in Networking template. Fixed field vocabulary
    (`SCENARIO_TEMPLATES.contact` in `src/lib/mapping-engine.ts`) provisioned onto the connected
    table.
  - `scenarioType: "custom"` — any Airtable table. All columns pass through 1:1 (via
    `buildCustomFieldMapping`); no fixed template.
- **Table mapping** — role → Airtable field name, cached once per (base, table) so the AI
  mapping call only runs at connect time.
- **Domain mapping** — extraction rule → canonical role, applied at autofill time. Contact
  scenarios use a preseeded LinkedIn rule (title regex) plus Gemini for the rest; Custom
  scenarios go straight to Gemini for every field.

## Install and load

Prerequisites: Node 20+, npm.

```bash
npm install
npm run build:extension:ui   # builds the extension's UI bundle (popup/options)
npm run build:extension      # packages it into dist/data-catalog-extension/
```

Then in Chrome:

1. Go to `chrome://extensions/`, enable Developer mode.
2. Click "Load unpacked".
3. Select `dist/data-catalog-extension/`.
4. Click the extension icon; it opens the popup on the current tab.
5. Right-click the icon → Options to connect an Airtable PAT and set up your first scenario.

`mapping-engine.js` regenerates automatically as part of `build:extension:ui`. To rebuild
just the engine (e.g. after editing `src/lib/mapping-engine.ts`):

```bash
npm run build:mapping-engine
```

## Backend config

The extension reads `data_catalog_backend_config.json` (gitignored — never commit your real key)
at load time. To set it up locally:

```bash
cp data_catalog_backend_config.example.json data_catalog_backend_config.json
```

Then edit the two fields:

```json
{
  "backend_url": "https://<your-deployment>.vercel.app",
  "api_key": "<shared secret matching DATA_CATALOG_API_KEY on the backend>"
}
```

## Backend deploy

The `api/` directory is a Vercel serverless project. Deploy it as-is:

```bash
vercel deploy
```

Required environment variables on the Vercel project:

- `DATA_CATALOG_API_KEY` — shared secret; must match the extension's `api_key`.
- `GEMINI_API_KEY` — from https://aistudio.google.com/apikey.

The extension never sends your Airtable PAT to Gemini; the PAT stays in `chrome.storage.local`
and is only forwarded to the Airtable REST calls under `/api/airtable` and `/api/records`.

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Vite dev server for the web preview (`src/pages/Index.tsx`) |
| `npm run build:mapping-engine` | Regenerate `mapping-engine.js` (esbuild IIFE) |
| `npm run build:extension:ui` | Build the loadable extension into `dist/data-catalog-extension/` |
| `npm run build:extension` | Package it, produce `dist/data-catalog-extension.zip` when `zip` is available |
| `npm run lint` | ESLint |
| `npm test` | Vitest run |

## License

Private — no license granted.
