import type { VercelRequest, VercelResponse } from "@vercel/node";

type Handler = (req: VercelRequest, res: VercelResponse) => Promise<void>;

/**
 * Wraps a Vercel handler with API key validation.
 * Swap the body of this function to use Supabase Auth JWT validation later.
 */
export function withAuth(handler: Handler): Handler {
  return async (req, res) => {
    const key =
      req.headers["x-api-key"] ??
      req.headers["authorization"]?.replace(/^Bearer\s+/i, "");

    if (!key || key !== process.env.DATA_CATALOG_API_KEY) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }

    await handler(req, res);
  };
}
