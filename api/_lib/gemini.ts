import { GoogleGenAI } from "@google/genai";

const MODEL = "gemini-3.5-flash-lite";

let client: GoogleGenAI | null = null;

function getClient(): GoogleGenAI {
  if (client) return client;
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error("Missing required environment variable: GEMINI_API_KEY");
  client = new GoogleGenAI({ apiKey });
  return client;
}

export interface GenerateJsonOptions {
  systemInstruction: string;
  prompt: string;
  /** Plain JSON Schema describing the expected response shape. */
  responseSchema: Record<string, unknown>;
}

const RETRYABLE_STATUS = new Set([429, 500, 503]);
const MAX_ATTEMPTS = 3;
const RETRY_DELAY_MS = 700;

function isRetryableError(e: unknown): boolean {
  const err = e as { status?: number; retryable?: boolean } | null;
  if (err?.retryable) return true;
  return err?.status != null && RETRYABLE_STATUS.has(err.status);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Prefix every log line with so `vercel logs` / the dashboard's log search can filter to just
 *  these calls (e.g. search "[DataCatalog:gemini]"). */
const LOG_PREFIX = "[DataCatalog:gemini]";

function errorSummary(e: unknown): { message: string; status?: number; retryable?: boolean } {
  if (e instanceof Error) {
    const err = e as Error & { status?: number; retryable?: boolean };
    return { message: err.message, status: err.status, retryable: err.retryable };
  }
  return { message: String(e) };
}

/** Calls Gemini with structured-output mode and returns the parsed JSON response.
 *  Retries on transient overload/rate-limit errors (Gemini's "high demand" 503s are common).
 *  Logs every attempt (stdout — visible in Vercel's Function/Runtime Logs) so a "nothing came
 *  back" report can be diagnosed from the dashboard instead of reproduced blind: request shape,
 *  raw response text, and the reason for every retry or final failure. */
export async function generateJson<T>(opts: GenerateJsonOptions): Promise<T> {
  const ai = getClient();
  const requestId = Math.random().toString(36).slice(2, 8);

  console.log(LOG_PREFIX, requestId, "request", {
    model: MODEL,
    promptLength: opts.prompt.length,
    responseSchemaPropertyCount: Object.keys(
      (opts.responseSchema.properties as Record<string, unknown> | undefined) ?? {}
    ).length,
  });

  let lastError: unknown;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      const response = await ai.models.generateContent({
        model: MODEL,
        contents: opts.prompt,
        config: {
          systemInstruction: opts.systemInstruction,
          responseMimeType: "application/json",
          responseSchema: opts.responseSchema,
        },
      });

      const text = response.text;
      if (!text) {
        console.warn(LOG_PREFIX, requestId, `attempt ${attempt}: empty response`, {
          finishReason: response.candidates?.[0]?.finishReason,
        });
        const err = new Error("Gemini returned an empty response") as Error & { retryable: boolean };
        err.retryable = true;
        throw err;
      }

      try {
        const parsed = JSON.parse(text) as T;
        console.log(LOG_PREFIX, requestId, `attempt ${attempt}: ok`, {
          responseLength: text.length,
          values: (parsed as { values?: unknown })?.values ?? parsed,
        });
        return parsed;
      } catch {
        // Occasionally Gemini emits degenerate output (e.g. a value stretched into hundreds of
        // repeated characters) that breaks JSON parsing entirely — a transient generation glitch,
        // not a real failure, so it's worth one retry rather than failing the whole extraction.
        console.warn(LOG_PREFIX, requestId, `attempt ${attempt}: invalid JSON`, {
          responseLength: text.length,
          responsePreview: text.slice(0, 500),
        });
        const err = new Error(`Gemini returned invalid JSON: ${text.slice(0, 200)}`) as Error & {
          retryable: boolean;
        };
        err.retryable = true;
        throw err;
      }
    } catch (e) {
      lastError = e;
      const summary = errorSummary(e);
      const willRetry = attempt < MAX_ATTEMPTS && isRetryableError(e);
      console.warn(LOG_PREFIX, requestId, `attempt ${attempt}: error`, { ...summary, willRetry });
      if (willRetry) {
        await sleep(RETRY_DELAY_MS * attempt);
        continue;
      }
      throw e;
    }
  }
  throw lastError;
}
