/**
 * Health check handler: returns 200 if ready, 503 if not. For Kubernetes / load balancers.
 */

import type { HttpHandler } from "../types.js";

export interface HealthOptions {
  /** Async function: return true if app is ready to serve (e.g. DB connected) */
  ready?: () => boolean | Promise<boolean>;
  /** Optional: custom path for readiness (default: only status) */
  live?: () => boolean | Promise<boolean>;
  /** Multiple checks: { db, redis, ... }. 200 if all ok, 503 with status per check if partial. */
  checks?: Record<string, () => boolean | Promise<boolean>>;
  /** Timeout per check in ms (default: 5000) */
  timeout?: number;
}

async function runCheck(
  fn: () => boolean | Promise<boolean>,
  ms: number
): Promise<boolean> {
  const timer = new Promise<never>((_, reject) =>
    setTimeout(() => reject(new Error("timeout")), ms)
  );
  try {
    const v = await Promise.race([Promise.resolve(fn()), timer]);
    return Boolean(v);
  } catch {
    return false;
  }
}

/**
 * Returns an HTTP handler for GET /health. Calls ready() or checks; 200 if all ok, 503 otherwise.
 */
export function health(options: HealthOptions = {}): HttpHandler {
  const { ready, checks, timeout = 5000 } = options;

  return async (_req, res) => {
    try {
      if (checks && Object.keys(checks).length > 0) {
        const results: Record<string, string> = {};
        let allOk = true;
        for (const [name, fn] of Object.entries(checks)) {
          const ok = await runCheck(fn, timeout);
          results[name] = ok ? "ok" : "timeout";
          if (!ok) allOk = false;
        }
        if (allOk) res.status(200).json({ status: "ok", checks: results });
        else res.status(503).json({ status: "degraded", checks: results });
        return;
      }
      const ok = await Promise.resolve(ready?.() ?? true);
      if (ok) res.status(200).json({ status: "ok" });
      else res.status(503).json({ status: "unavailable" });
    } catch {
      res.status(503).json({ status: "unavailable" });
    }
  };
}
