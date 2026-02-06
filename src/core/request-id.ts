/**
 * Request ID middleware: add X-Request-Id to request and response (for tracing).
 * Uses client-provided header if present, otherwise generates (crypto.randomUUID).
 */

import * as crypto from "node:crypto";
import type { Middleware } from "../types.js";

export interface RequestIdOptions {
  /** Header name (default: 'X-Request-Id') */
  headerName?: string;
  /** Generator (default: crypto.randomUUID) */
  generator?: () => string;
}

function defaultGenerator(): string {
  return crypto.randomUUID();
}

export function requestId(options: RequestIdOptions = {}): Middleware {
  const { headerName = "x-request-id", generator = defaultGenerator } = options;
  const headerLower = headerName.toLowerCase();

  return (req, res, next) => {
    const existing = req.headers[headerLower];
    const id = typeof existing === "string" && existing.length > 0 ? existing : generator();
    (req as { requestId?: string }).requestId = id;
    res.setHeader(headerName, id);
    return next();
  };
}
