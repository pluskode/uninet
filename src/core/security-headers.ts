/**
 * Security headers middleware (Helmet-style): X-Content-Type-Options, X-Frame-Options, etc.
 */

import type { Middleware } from "../types.js";

export interface SecurityHeadersOptions {
  /** Enable Strict-Transport-Security (only use over HTTPS) */
  hsts?: boolean;
  /** HSTS max-age in seconds (default: 31536000 = 1 year) */
  hstsMaxAge?: number;
  /** X-Content-Type-Options (default: 'nosniff') */
  noSniff?: boolean;
  /** X-Frame-Options (default: 'DENY'); set to 'SAMEORIGIN' if needed */
  frameOptions?: string | false;
  /** X-XSS-Protection (legacy; default: '0' to disable) */
  xssFilter?: boolean;
}

const DEFAULT_HSTS_MAX_AGE = 31536000;

export function securityHeaders(options: SecurityHeadersOptions = {}): Middleware {
  const {
    hsts = false,
    hstsMaxAge = DEFAULT_HSTS_MAX_AGE,
    noSniff = true,
    frameOptions = "DENY",
    xssFilter = false,
  } = options;

  return (_req, res, next) => {
    if (noSniff) res.setHeader("X-Content-Type-Options", "nosniff");
    if (frameOptions) res.setHeader("X-Frame-Options", frameOptions);
    res.setHeader("X-XSS-Protection", xssFilter ? "1; mode=block" : "0");
    if (hsts) res.setHeader("Strict-Transport-Security", `max-age=${hstsMaxAge}; includeSubDomains`);
    return next();
  };
}
