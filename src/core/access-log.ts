/**
 * Access log middleware: log method, path, status, duration (morgan-style).
 */

import type { Middleware } from "../types.js";

export interface AccessLogOptions {
  /** 'short' = method path status duration; 'combined' = + date, referrer, user-agent */
  format?: "short" | "combined";
  /** Write stream (default: process.stdout) */
  stream?: { write: (s: string) => void };
  /** Paths to skip logging (e.g. high-frequency poll endpoints) */
  ignorePaths?: string[];
}

function matchesIgnore(path: string, ignorePaths?: string[]): boolean {
  if (!ignorePaths?.length) return false;
  return ignorePaths.some((p) => path === p || (p.endsWith("*") && path.startsWith(p.slice(0, -1))));
}

export function accessLog(options: AccessLogOptions = {}): Middleware {
  const { format = "short", stream = process.stdout, ignorePaths } = options;

  return (req, res, next) => {
    if (matchesIgnore(req.path ?? "", ignorePaths)) return next();
    const start = Date.now();
    const onFinish = () => {
      const status = (res.raw as { statusCode?: number }).statusCode ?? 0;
      const duration = Date.now() - start;
      if (format === "short") {
        stream.write(`${req.method} ${req.path} ${status} ${duration}ms\n`);
      } else {
        const date = new Date().toISOString();
        const referrer = req.headers["referer"] ?? req.headers["referrer"] ?? "-";
        const ua = req.headers["user-agent"] ?? "-";
        stream.write(`${req.method} ${req.path} ${status} ${duration}ms - ${date} "${referrer}" "${ua}"\n`);
      }
    };
    res.raw.on("finish", onFinish);
    return next();
  };
}
