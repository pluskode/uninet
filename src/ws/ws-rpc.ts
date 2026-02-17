/**
 * RPC over WebSocket: run HTTP router for __rpc payloads and capture response.
 * Used internally when client sends type === "__rpc" (socket-first API).
 */

import type { RequestContext, ResponseContext, QueryRecord } from "../types.js";
import type { Router } from "../core/router.js";
import type { Middleware } from "../types.js";
import { runMiddleware } from "../core/middleware.js";
import { formatError } from "../core/errors.js";

const NOT_FOUND_BODY = { message: "Not Found", statusCode: 404 };

export interface RpcPayload {
  requestId: string;
  method: string;
  path: string;
  query?: Record<string, string | string[]>;
  headers?: Record<string, string>;
  body?: unknown;
  /** Client package identity (uninet-client); optional validation */
  package?: string;
  version?: string;
}

export interface RpcResult {
  status: number;
  headers?: Record<string, string>;
  body?: unknown;
}

function buildQueryString(query: Record<string, string | string[]>): string {
  const parts: string[] = [];
  for (const [k, v] of Object.entries(query)) {
    if (Array.isArray(v)) {
      for (const item of v) parts.push(`${encodeURIComponent(k)}=${encodeURIComponent(String(item))}`);
    } else {
      parts.push(`${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`);
    }
  }
  return parts.length ? "?" + parts.join("&") : "";
}

/** Create a minimal RequestContext from RPC payload (no real IncomingMessage). */
function createRpcRequestContext(payload: RpcPayload, params: Record<string, string>): RequestContext {
  const method = (payload.method || "GET").toUpperCase();
  const path = payload.path || "/";
  const query = (payload.query ?? {}) as QueryRecord;
  const search = buildQueryString(payload.query ?? {});
  const url = path + search;
  const headers = payload.headers ?? {};

  const fakeRaw = {
    method,
    url,
    headers: Object.fromEntries(
      Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v])
    ) as Record<string, string | string[] | undefined>,
  };

  return {
    method,
    url,
    path,
    get headers() {
      const out: Record<string, string> = {};
      for (const [k, v] of Object.entries(fakeRaw.headers)) {
        if (v !== undefined) out[k] = Array.isArray(v) ? v.join(", ") : String(v);
      }
      return out;
    },
    query,
    params,
    body: payload.body,
    raw: fakeRaw as import("node:http").IncomingMessage,
  };
}

/** Create a ResponseContext that captures status, headers, body instead of writing to a socket. */
function createCaptureResponse(): {
  res: ResponseContext;
  getResult: () => RpcResult;
  resolve: () => void;
  promise: Promise<void>;
} {
  let statusCode = 200;
  const headers: Record<string, string> = {};
  let body: unknown;
  let resolved = false;
  let resolveFn: () => void;
  const promise = new Promise<void>((r) => {
    resolveFn = r;
  });

  const raw = {
    statusCode: 200,
    headersSent: false,
    setHeader(name: string, value: string | number | readonly string[]) {
      (headers as Record<string, string>)[name.toLowerCase()] = Array.isArray(value) ? value.join(", ") : String(value);
    },
    end(data?: string | Buffer) {
      if (resolved) return;
      resolved = true;
      this.headersSent = true;
      if (data !== undefined && data.length > 0) {
        const str = typeof data === "string" ? data : data.toString("utf8");
        try {
          body = JSON.parse(str);
        } catch {
          body = str;
        }
      }
      resolveFn();
    },
    on: () => {},
    write: () => {},
    removeListener: () => {},
  };

  const res: ResponseContext = {
    raw: raw as unknown as import("node:http").ServerResponse,
    status(code: number) {
      statusCode = code;
      raw.statusCode = code;
      return res;
    },
    setHeader(name: string, value: string | number | readonly string[]) {
      raw.setHeader(name, value);
      return res;
    },
    json(data: unknown) {
      if (!raw.headersSent) {
        raw.statusCode = statusCode;
        raw.setHeader("Content-Type", "application/json; charset=utf-8");
      }
      raw.end(JSON.stringify(data));
    },
    sendPrepared(bodyBuf: Buffer | string) {
      if (!raw.headersSent) {
        raw.statusCode = statusCode;
        raw.setHeader("Content-Type", "application/json; charset=utf-8");
      }
      raw.end(bodyBuf);
    },
    text(data: string) {
      if (!raw.headersSent) {
        raw.statusCode = statusCode;
        raw.setHeader("Content-Type", "text/plain; charset=utf-8");
      }
      raw.end(data);
    },
    redirect() {
      return res;
    },
    error(err: unknown) {
      const payload = formatError(err);
      if (!raw.headersSent) {
        statusCode = payload.statusCode;
        raw.statusCode = statusCode;
        raw.setHeader("Content-Type", "application/json; charset=utf-8");
      }
      raw.end(JSON.stringify(payload));
      resolveFn();
    },
    end() {
      raw.end();
    },
    stream: async () => {},
    etag: () => res,
    download: async () => {},
  };

  const getResult = (): RpcResult => ({
    status: statusCode,
    headers: Object.keys(headers).length ? headers : undefined,
    body,
  });

  return {
    res,
    getResult,
    resolve: resolveFn!,
    promise,
  };
}

/** Optional: reject if client is not uninet-client (e.g. wrong package name). */
const EXPECTED_CLIENT_PACKAGE = "uninet-client";

export function validateRpcClient(payload: RpcPayload): RpcResult | null {
  if (payload.package !== undefined && payload.package !== EXPECTED_CLIENT_PACKAGE) {
    return {
      status: 400,
      body: { message: "Invalid client: expected uninet-client", statusCode: 400 },
    };
  }
  return null;
}

/**
 * Run one HTTP-like request from RPC payload through the router and return result.
 * Used by WS message handler when type === "__rpc".
 */
export async function runRpcRequest(
  router: Router,
  middlewares: Middleware[],
  payload: RpcPayload
): Promise<RpcResult> {
  const validation = validateRpcClient(payload);
  if (validation) return validation;

  const method = (payload.method || "GET").toUpperCase();
  const path = payload.path || "/";

  const match = router.match(method, path);
  if (!match) {
    return { status: 404, body: NOT_FOUND_BODY };
  }

  const { route, params } = match;
  if (route.kind !== "http") {
    return { status: 404, body: NOT_FOUND_BODY };
  }

  const { res, getResult, promise } = createCaptureResponse();
  const req = createRpcRequestContext(payload, params);

  const handler = route.handler;
  const bodySchema = route.bodySchema;
  const querySchema = route.querySchema;

  const final = async () => {
    if ((res.raw as { headersSent?: boolean }).headersSent) return;
    try {
      if (querySchema) {
        try {
          querySchema.parse(req.query);
        } catch (e) {
          const err = e as Error & { issues?: unknown[]; errors?: unknown[] };
          const issues = err.issues ?? err.errors;
          if (issues && Array.isArray(issues)) {
            res.status(400).json({ message: "Validation failed", errors: issues });
          } else {
            res.status(400).json({
              message: err.message ?? "Validation failed",
              errors: [{ message: String(e) }],
            });
          }
          return;
        }
      }
      if (bodySchema && req.body !== undefined) {
        try {
          req.body = bodySchema.parse(req.body);
        } catch (e) {
          const err = e as Error & { issues?: unknown[]; errors?: unknown[] };
          const issues = err.issues ?? err.errors;
          if (issues && Array.isArray(issues)) {
            res.status(400).json({ message: "Validation failed", errors: issues });
          } else {
            res.status(400).json({
              message: err.message ?? "Validation failed",
              errors: [{ message: String(e) }],
            });
          }
          return;
        }
      }
      await handler(req, res);
      if (!(res.raw as { headersSent?: boolean }).headersSent) res.end();
    } catch (err) {
      if (!(res.raw as { headersSent?: boolean }).headersSent) {
        res.error(err);
      }
    }
  };

  runMiddleware(middlewares, req, res, final);
  await promise;
  return getResult();
}
