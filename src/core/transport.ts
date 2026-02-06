/**
 * Default Node HTTP transport. Pluggable via options.transport.
 */

import * as http from "node:http";
import type { Transport } from "../types.js";

export const defaultTransport: Transport = {
  createServer(): ReturnType<typeof http.createServer> {
    return http.createServer();
  },
};
