/**
 * Cookie parser middleware: parse Cookie header into req.cookies.
 * res.cookie() and res.clearCookie() for setting cookies. Optional signing.
 */

import type { Middleware, CookieOptions } from "../types.js";

function parseCookie(header: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    const name = decodeURIComponent(part.slice(0, eq).trim());
    const value = decodeURIComponent(part.slice(eq + 1).trim());
    out[name] = value;
  }
  return out;
}

function serializeCookie(name: string, value: string, options: CookieOptions = {}): string {
  let s = `${encodeURIComponent(name)}=${encodeURIComponent(value)}`;
  if (options.maxAge != null) s += `; Max-Age=${options.maxAge}`;
  if (options.expires) s += `; Expires=${options.expires.toUTCString()}`;
  if (options.path) s += `; Path=${options.path}`;
  if (options.domain) s += `; Domain=${options.domain}`;
  if (options.secure) s += "; Secure";
  if (options.httpOnly) s += "; HttpOnly";
  if (options.sameSite) s += `; SameSite=${options.sameSite}`;
  return s;
}

export function cookieParser(secret?: string): Middleware {
  return (req, res, next) => {
    const header = req.headers["cookie"] ?? "";
    req.cookies = parseCookie(header);
    (res as { cookie?: (name: string, value: string, options?: CookieOptions) => typeof res }).cookie = function (
      name: string,
      value: string,
      options?: CookieOptions
    ) {
      const v = secret && options?.signed ? sign(value, secret) : value;
      const existing = res.raw.getHeader("Set-Cookie") as string | string[] | undefined;
      const arr = existing ? (Array.isArray(existing) ? existing : [existing]) : [];
      arr.push(serializeCookie(name, v, options));
      res.raw.setHeader("Set-Cookie", arr);
      return res;
    };
    (res as { clearCookie?: (name: string, options?: Pick<CookieOptions, "path" | "domain">) => typeof res }).clearCookie = function (
      name: string,
      options?: Pick<CookieOptions, "path" | "domain">
    ) {
      res.raw.setHeader(
        "Set-Cookie",
        serializeCookie(name, "", { ...options, maxAge: 0, path: options?.path ?? "/" })
      );
      return res;
    };
    return next();
  };
}

function sign(value: string, secret: string): string {
  const crypto = getCrypto();
  if (!crypto) return value;
  const h = crypto.createHmac("sha256", secret);
  h.update(value);
  return `s:${value}.${h.digest("hex").slice(0, 32)}`;
}

function getCrypto(): typeof import("node:crypto") | null {
  try {
    if (typeof require !== "undefined") return require("node:crypto") as typeof import("node:crypto");
  } catch {
    // ignore
  }
  try {
    const { createRequire } = require("node:module") as { createRequire: (u: string) => NodeRequire };
    const u = (typeof import.meta !== "undefined" && (import.meta as { url?: string }).url) || "";
    return createRequire(u)("node:crypto") as typeof import("node:crypto");
  } catch {
    return null;
  }
}
