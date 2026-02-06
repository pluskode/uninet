/**
 * Structured logging (span context): traceId/spanId per request, JSON log on finish.
 * Optional OpenTelemetry-style; no mandatory vendor. Use req.span / res.span in handlers.
 */

import { randomUUID } from "node:crypto";
import type { Middleware } from "../types.js";

export interface StructuredLogOptions {
  /** Use incoming X-Trace-Id header if present; otherwise generate */
  useTraceIdHeader?: boolean;
  /** Header name for trace ID (default: x-trace-id) */
  traceIdHeader?: string;
  /** Inject trace/span IDs into response headers for downstream */
  injectResponseHeaders?: boolean;
  /** Response header names (default: X-Trace-Id, X-Span-Id) */
  responseTraceHeader?: string;
  responseSpanHeader?: string;
  /** Log shape. Default: { traceId, spanId, method, path, statusCode, durationMs } */
  log?(payload: StructuredLogPayload): void;
  /** Stream to write JSON lines (default: process.stdout) */
  stream?: { write: (s: string) => void };
}

export interface StructuredLogPayload {
  traceId: string;
  spanId: string;
  method: string;
  path: string;
  statusCode: number;
  durationMs: number;
}

const defaultLog = (payload: StructuredLogPayload, stream: { write: (s: string) => void }) => {
  stream.write(JSON.stringify(payload) + "\n");
};

export function structuredLog(options: StructuredLogOptions = {}): Middleware {
  const {
    useTraceIdHeader = true,
    traceIdHeader = "x-trace-id",
    injectResponseHeaders = true,
    responseTraceHeader = "x-trace-id",
    responseSpanHeader = "x-span-id",
    stream = process.stdout,
  } = options;
  const logFn = options.log ?? ((p) => defaultLog(p, stream));

  return (req, res, next) => {
    const traceId =
      useTraceIdHeader && req.headers[traceIdHeader]
        ? String(req.headers[traceIdHeader]).trim()
        : randomUUID();
    const spanId = randomUUID();
    const span = { traceId, spanId };
    (req as { span?: { traceId: string; spanId: string } }).span = span;
    (res as { span?: { traceId: string; spanId: string } }).span = span;

    if (injectResponseHeaders && !res.raw.headersSent) {
      res.setHeader(responseTraceHeader, traceId);
      res.setHeader(responseSpanHeader, spanId);
    }

    const start = Date.now();
    const onFinish = () => {
      const statusCode = (res.raw as { statusCode?: number }).statusCode ?? 0;
      const durationMs = Date.now() - start;
      logFn({ traceId, spanId, method: req.method, path: req.path, statusCode, durationMs });
    };
    res.raw.on("finish", onFinish);

    return next();
  };
}
