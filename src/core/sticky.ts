/**
 * Sticky session helper: return a key from the request for load balancer affinity.
 * Use with LB sticky session (e.g. by cookie or header) so the same client hits the same instance for WebSocket.
 */

import type { RequestContext } from "../types.js";

/**
 * Returns a value suitable for load balancer sticky session (e.g. cookie or header).
 * Default header: x-session-id. Use this key when configuring your LB so the same client is routed to the same instance.
 */
export function getStickyKey(req: RequestContext, headerName = "x-session-id"): string | undefined {
  const v = req.headers[headerName];
  return typeof v === "string" && v.length > 0 ? v : undefined;
}
