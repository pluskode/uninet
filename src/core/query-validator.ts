/**
 * Query string validator middleware — Zod-style.
 * Use with any schema that has .parse(data). Example: queryValidator(z.object({ limit: z.number().max(100) }))
 */

import type { Middleware } from "../types.js";

/** Schema with a parse method (Zod, Yup, etc.) */
export interface ParseSchema<T = unknown> {
  parse(data: unknown): T;
}

/**
 * Validates req.query with the given schema. On success, does not modify req.
 * On failure, sends 400 with { message, errors }.
 */
export function queryValidator<T = unknown>(schema: ParseSchema<T>): Middleware {
  return (req, res, next): void | Promise<void> => {
    try {
      schema.parse(req.query);
      return next();
    } catch (e) {
      const err = e as Error & { issues?: unknown[]; errors?: unknown[] };
      const issues = err.issues ?? err.errors;
      if (issues && Array.isArray(issues)) {
        res.status(400).json({ message: "Query validation failed", errors: issues });
      } else {
        res.status(400).json({
          message: err.message ?? "Query validation failed",
          errors: [{ message: String(e) }],
        });
      }
      return;
    }
  };
}
