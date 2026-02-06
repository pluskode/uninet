/**
 * CORS middleware: set Access-Control-* headers. Configurable origin, methods, credentials.
 */

import type { Middleware } from "../types.js";

export interface CorsOptions {
  origin?: string | string[] | ((origin: string | undefined) => string | false);
  methods?: string[];
  allowedHeaders?: string[];
  exposedHeaders?: string[];
  credentials?: boolean;
  maxAge?: number;
}

const DEFAULT_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"];
const DEFAULT_HEADERS = ["Content-Type", "Authorization", "X-Requested-With", "Accept"];

export function cors(options: CorsOptions = {}): Middleware {
  const {
    origin = "*",
    methods = DEFAULT_METHODS,
    allowedHeaders = DEFAULT_HEADERS,
    exposedHeaders = [],
    credentials = false,
    maxAge = 86400,
  } = options;

  return (req, res, next) => {
    const reqOrigin = req.headers["origin"];
    let acOrigin: string | undefined;
    if (typeof origin === "function") {
      acOrigin = origin(reqOrigin) || undefined;
    } else if (Array.isArray(origin)) {
      acOrigin = reqOrigin && origin.includes(reqOrigin) ? reqOrigin : origin[0];
    } else {
      acOrigin = origin === "*" && !credentials ? "*" : (reqOrigin ?? origin);
    }
    res.setHeader("Access-Control-Allow-Origin", acOrigin ?? "*");
    res.setHeader("Access-Control-Allow-Methods", methods.join(", "));
    res.setHeader("Access-Control-Allow-Headers", allowedHeaders.join(", "));
    if (exposedHeaders.length) res.setHeader("Access-Control-Expose-Headers", exposedHeaders.join(", "));
    if (credentials) res.setHeader("Access-Control-Allow-Credentials", "true");
    if (maxAge != null) res.setHeader("Access-Control-Max-Age", String(maxAge));
    if (req.method === "OPTIONS") {
      res.status(204).end();
      return;
    }
    return next();
  };
}
