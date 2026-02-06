/**
 * Body parser middleware: no-op when server already parses body (JSON, urlencoded, text).
 * Export for API compatibility; use for custom parsing or document that body is parsed by default.
 */

import type { Middleware } from "../types.js";

export function bodyParser(): Middleware {
  return (_req, _res, next) => next();
}
