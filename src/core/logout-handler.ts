/**
 * Logout handler: clear auth cookies and send 204. Use with app.post("/auth/logout", createLogoutHandler([...])).
 * Does not require cookieParser; sets Set-Cookie with Max-Age=0 to clear cookies.
 */

import type { HttpHandler } from "../types.js";

function clearCookieHeader(name: string, path = "/", domain?: string): string {
  let s = `${encodeURIComponent(name)}=; Max-Age=0; Path=${path}`;
  if (domain) s += `; Domain=${domain}`;
  return s;
}

export interface CreateLogoutHandlerOptions {
  /** Cookie names to clear (e.g. ["session", "token"]) */
  cookieNames?: string[];
  /** Path used when clearing cookies (default: "/") */
  path?: string;
  /** Domain used when clearing cookies (optional) */
  domain?: string;
}

/**
 * Returns an HTTP handler that clears the given cookies and sends 204 No Content.
 * Works with or without cookieParser. Use after cookieParser if you also want res.clearCookie() available elsewhere.
 *
 * @example
 * app.use(cookieParser());
 * app.post("/auth/logout", createLogoutHandler(["session", "token"]));
 *
 * // Or with options:
 * app.post("/auth/logout", createLogoutHandler({ cookieNames: ["session"], path: "/" }));
 */
export function createLogoutHandler(
  cookieNamesOrOptions: string[] | CreateLogoutHandlerOptions = []
): HttpHandler {
  const options: CreateLogoutHandlerOptions =
    Array.isArray(cookieNamesOrOptions)
      ? { cookieNames: cookieNamesOrOptions }
      : cookieNamesOrOptions;
  const names = options.cookieNames ?? [];
  const path = options.path ?? "/";
  const domain = options.domain;

  return (_req, res) => {
    const existing = res.raw.getHeader("Set-Cookie") as string | string[] | undefined;
    const arr = existing ? (Array.isArray(existing) ? [...existing] : [existing]) : [];
    for (const name of names) {
      arr.push(clearCookieHeader(name, path, domain));
    }
    if (arr.length > 0) res.raw.setHeader("Set-Cookie", arr);
    res.status(204).end();
  };
}
