/**
 * Unified error model: typed HTTP errors, safe JSON formatting (no stack in prod).
 */

const isProd = process.env.NODE_ENV === "production";

export class HttpError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
    public readonly code?: string
  ) {
    super(message);
    this.name = "HttpError";
    Object.setPrototypeOf(this, HttpError.prototype);
  }
}

export function isHttpError(err: unknown): err is HttpError {
  return err instanceof HttpError;
}

export function createError(
  statusCode: number,
  message: string,
  code?: string
): HttpError {
  return new HttpError(statusCode, message, code);
}

/** Format error for JSON response. No stack in production. */
export function formatError(err: unknown): {
  message: string;
  statusCode: number;
  code?: string;
  stack?: string;
} {
  const statusCode = isHttpError(err) ? err.statusCode : 500;
  const message =
    isHttpError(err) ? err.message : err instanceof Error ? err.message : "Internal Server Error";
  const code = isHttpError(err) ? err.code : undefined;
  const stack = !isProd && err instanceof Error ? err.stack : undefined;
  return { message, statusCode, code, stack };
}
