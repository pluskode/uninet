/**
 * Linear middleware execution: no next() recursion traps.
 * Predictable order; next() advances to next middleware or route handler.
 */

import type { RequestContext, ResponseContext, Middleware } from "../types.js";

export function runMiddleware(
  middlewares: Middleware[],
  req: RequestContext,
  res: ResponseContext,
  final: () => void | Promise<void>
): void | Promise<void> {
  let i = 0;
  const next = (): Promise<void> => {
    if (i >= middlewares.length) {
      return Promise.resolve().then(final);
    }
    const mw = middlewares[i++];
    const result = mw(req, res, next);
    if (result instanceof Promise) {
      return result;
    }
    return Promise.resolve();
  };
  return next();
}
