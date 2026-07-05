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
  if (middlewares.length === 0) {
    return final();
  }
  let i = 0;
  const next = (): Promise<void> => {
    if (i >= middlewares.length) {
      const f = final();
      return f instanceof Promise ? f : Promise.resolve();
    }
    const mw = middlewares[i++];
    const result = mw(req, res, next);
    return result instanceof Promise ? result : Promise.resolve();
  };
  return next();
}
