/**
 * Rate limiting middleware: limit requests per key (e.g. IP) per time window.
 * In-memory store; use Redis adapter for multi-instance.
 */

import type { Middleware } from "../types.js";

export interface RateLimitPathConfig {
  windowMs?: number;
  max: number;
}

export interface RateLimitOptions {
  /** Time window in ms (e.g. 60_000 = 1 min) */
  windowMs?: number;
  /** Max requests per window per key (used when paths not set) */
  max?: number;
  /** Per-path limits; paths without entry use default */
  paths?: Record<string, RateLimitPathConfig>;
  /** Default config when using paths (required if paths set) */
  default?: RateLimitPathConfig & { windowMs: number };
  /** Key function (default: IP or X-Forwarded-For) */
  key?: (req: { headers: Record<string, string>; path: string; raw: { socket?: { remoteAddress?: string } } }) => string;
  /** Paths to skip rate limiting (e.g. /chat/poll, /health) */
  ignorePaths?: string[];
}

function matchesIgnore(path: string, ignorePaths?: string[]): boolean {
  if (!ignorePaths?.length) return false;
  return ignorePaths.some((p) => path === p || (p.endsWith("*") && path.startsWith(p.slice(0, -1))));
}

interface Entry {
  count: number;
  resetAt: number;
}

function getPathConfig(path: string, opts: RateLimitOptions): { windowMs: number; max: number } {
  const def = opts.default ?? { windowMs: opts.windowMs ?? 60_000, max: opts.max ?? 200 };
  if (!opts.paths) return def;
  const pc = opts.paths[path];
  if (pc) return { windowMs: pc.windowMs ?? def.windowMs, max: pc.max };
  return def;
}

export function rateLimit(options: RateLimitOptions): Middleware {
  const { key: keyFn } = options;
  const getKey =
    keyFn ??
    ((req) => {
      const forwarded = req.headers["x-forwarded-for"];
      const ip = typeof forwarded === "string" ? forwarded.split(",")[0]?.trim() : forwarded;
      return ip ?? req.raw?.socket?.remoteAddress ?? req.path ?? "unknown";
    });

  const store = new Map<string, Entry>();
  function prune() {
    const now = Date.now();
    for (const [k, v] of store.entries()) {
      if (v.resetAt <= now) store.delete(k);
    }
  }

  return (req, res, next) => {
    if (matchesIgnore(req.path ?? "", options.ignorePaths)) return next();
    const path = req.path ?? "";
    const { windowMs, max } = getPathConfig(path, options);
    if (store.size > 10000) prune();
    const k = options.paths ? getKey(req) + "::" + path : getKey(req);
    const now = Date.now();
    let entry = store.get(k);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + windowMs };
      store.set(k, entry);
    }
    entry.count++;
    const remaining = Math.max(0, max - entry.count);
    res.setHeader("X-RateLimit-Limit", String(max));
    res.setHeader("X-RateLimit-Remaining", String(remaining));
    if (entry.count > max) {
      res.setHeader("Retry-After", String(Math.ceil((entry.resetAt - now) / 1000)));
      res.status(429).json({
        message: "Too Many Requests",
        statusCode: 429,
        code: "RATE_LIMIT_EXCEEDED",
      });
      return;
    }
    return next();
  };
}
