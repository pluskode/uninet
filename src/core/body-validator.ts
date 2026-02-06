/**
 * Request body validator middleware — Zod-style.
 * Use with any schema that has .parse(data). Example: bodyValidator(z.object({ name: z.string() }))
 * Install zod (optional): npm i zod
 */

import type { Middleware } from "../types.js";

/** Schema with a parse method (Zod, Yup, etc.) */
export interface ParseSchema<T = unknown> {
  parse(data: unknown): T;
}

/**
 * Validates req.body with the given schema. On success, replaces req.body with parsed value.
 * On failure, sends 400 with { message, errors } (ZodError.issues when available).
 */
export function bodyValidator<T = unknown>(schema: ParseSchema<T>): Middleware {
  return (req, res, next): void | Promise<void> => {
    try {
      req.body = schema.parse(req.body) as T;
      return next();
    } catch (e) {
      const err = e as Error & { issues?: unknown[]; errors?: unknown[] };
      const issues = err.issues ?? err.errors;
      if (issues && Array.isArray(issues)) {
        res.status(400).json({ message: "Validation failed", errors: issues });
      } else {
        res.status(400).json({
          message: err.message ?? "Validation failed",
          errors: [{ message: String(err) }],
        });
      }
      return;
    }
  };
}
