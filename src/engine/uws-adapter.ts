/**
 * uWS engine: use createServer({ engine: "uws" }) for high throughput.
 * Uses bundled uws-core (local C++ binaries) — no external dependency.
 * Same App API; engine switch is under the hood.
 */

import { createServer } from "../core/server.js";
import type { CreateServerOptions, App } from "../types.js";

/**
 * Create server with uWS engine. Same API as createServer({ engine: "uws" }).
 * Use when you want an explicit import; otherwise createServer({ engine: "uws" }) is enough.
 */
export function createServerUws(options: CreateServerOptions = {}): App {
  return createServer({ ...options, engine: "uws" });
}
