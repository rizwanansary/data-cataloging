#!/usr/bin/env bash
set -euo pipefail

if [[ -z "${BASE_URL:-}" ]]; then
  echo "Error: BASE_URL is not set."
  echo "Usage:"
  echo "  DATA_CATALOG_API_KEY=\"...\" BASE_URL=\"https://<your-deployment>.vercel.app\" bash scripts/verify-vercel-api.sh"
  exit 1
fi

if [[ -z "${DATA_CATALOG_API_KEY:-}" ]]; then
  echo "Error: DATA_CATALOG_API_KEY is not set."
  echo "Usage:"
  echo "  DATA_CATALOG_API_KEY=\"...\" BASE_URL=\"https://<your-deployment>.vercel.app\" bash scripts/verify-vercel-api.sh"
  exit 1
fi

echo "Base URL: $BASE_URL"
echo

echo "== 1) POST /api/airtable (action=bases) — requires a PAT in the body =="
echo "     (skipped in this sanity check; supply a PAT and rerun manually)"
echo

echo "== 2) POST /api/gemini — probes the Gemini connection =="
curl -sS -D - \
  -H "Content-Type: application/json" \
  -H "X-API-Key: $DATA_CATALOG_API_KEY" \
  -X POST "$BASE_URL/api/gemini" \
  -d '{"action":"page-extract","signals":{"url":"https://example.com","title":"","og":{},"meta":{},"jsonLd":[],"textSample":""},"roles":[]}'
echo
