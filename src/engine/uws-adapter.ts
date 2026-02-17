/**
 * Alias for createServer (uWS-backed). Same API.
 */
import { createServer } from "../core/server.js";
import type { CreateServerOptions, App } from "../types.js";

export function createServerUws(options: CreateServerOptions = {}): App {
  return createServer(options);
}
