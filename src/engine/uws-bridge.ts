/**
 * Bridge uWS HttpRequest/HttpResponse to uninet RequestContext/ResponseContext.
 * Under the hood only — same API for users.
 */

import * as path from "node:path";
import * as fs from "node:fs";
import type { RequestContext, ResponseContext, QueryRecord } from "../types.js";
import { formatError } from "../core/errors.js";

const QUERY_SEP = "?";
const AMP = "&";
const EQ = "=";

function parseQuery(search: string): QueryRecord {
  if (!search || search.charAt(0) !== "?") return {};
  const out: QueryRecord = {};
  const q = search.slice(1);
  for (const part of q.split(AMP)) {
    const i = part.indexOf(EQ);
    if (i === -1) {
      const k = decodeURIComponent(part.replace(/\+/g, " "));
      out[k] = out[k] === undefined ? "" : (Array.isArray(out[k]) ? out[k] : [out[k] as string, ""]);
    } else {
      const k = decodeURIComponent(part.slice(0, i).replace(/\+/g, " "));
      const v = decodeURIComponent(part.slice(i + 1).replace(/\+/g, " "));
      if (out[k] === undefined) out[k] = v;
      else if (Array.isArray(out[k])) (out[k] as string[]).push(v);
      else out[k] = [out[k] as string, v];
    }
  }
  return out;
}

function parseBody(buffer: Buffer, contentType: string): unknown {
  const ct = contentType.toLowerCase();
  if (ct.includes("application/json")) {
    try {
      return JSON.parse(buffer.toString("utf8"));
    } catch {
      return undefined;
    }
  }
  if (ct.includes("application/x-www-form-urlencoded")) {
    const str = buffer.toString("utf8");
    const out: Record<string, string> = {};
    for (const part of str.split("&")) {
      const eq = part.indexOf("=");
      const k = decodeURIComponent(part.slice(0, eq).replace(/\+/g, " "));
      const v = eq === -1 ? "" : decodeURIComponent(part.slice(eq + 1).replace(/\+/g, " "));
      if (out[k] === undefined) out[k] = v;
      else if (Array.isArray(out[k])) (out[k] as string[]).push(v);
      else out[k] = [out[k] as string, v];
    }
    return out;
  }
  return buffer.length ? buffer.toString("utf8") : undefined;
}

export interface UwsHttpRequest {
  getUrl(): string;
  getMethod(): string;
  getHeader(key: string): string;
  forEach(cb: (key: string, value: string) => void): void;
}

export interface UwsHttpResponse {
  writeStatus(status: string): UwsHttpResponse;
  writeHeader(key: string, value: string): UwsHttpResponse;
  write(chunk: string | ArrayBuffer | Uint8Array): boolean;
  end(body?: string | ArrayBuffer | Uint8Array, closeConnection?: boolean): UwsHttpResponse;
  onData(handler: (chunk: ArrayBuffer, isLast: boolean) => void): UwsHttpResponse;
  onAborted(handler: () => void): UwsHttpResponse;
  cork(cb: () => void): void;
  getWriteOffset(): number;
  onWritable?(handler: (offset: number) => boolean): UwsHttpResponse;
}

/** Lazy request context for uWS: headers and query on first access. */
export function createRequestContextFromUws(
  req: UwsHttpRequest,
  pathOnly: string,
  params: Record<string, string>
): RequestContext {
  const url = req.getUrl() || "/";
  const search = url.includes(QUERY_SEP) ? url.slice(url.indexOf(QUERY_SEP)) : "";
  let _headers: Record<string, string> | null = null;
  let _query: import("../types.js").QueryRecord | null = null;
  return {
    get method() {
      return (req.getMethod() || "GET").toUpperCase();
    },
    url,
    path: pathOnly,
    get headers() {
      if (_headers === null) {
        _headers = {};
        req.forEach((k, v) => {
          _headers![k.toLowerCase()] = v;
        });
      }
      return _headers;
    },
    get query() {
      if (_query === null) _query = parseQuery(search);
      return _query;
    },
    params,
    body: undefined,
    raw: req as unknown as import("node:http").IncomingMessage,
  };
}

export function createResponseContextFromUws(res: UwsHttpResponse): ResponseContext {
  let statusCode = 200;
  let headersSent = false;
  const finishCallbacks: (() => void)[] = [];
  function emitFinish() {
    finishCallbacks.forEach((f) => f());
  }
  const raw = {
    get headersSent() {
      return headersSent;
    },
    get statusCode() {
      return statusCode;
    },
    on(ev: string, fn: () => void) {
      if (ev === "finish") finishCallbacks.push(fn);
      return raw;
    },
  };

  const resCtx: ResponseContext = {
    raw: raw as unknown as import("node:http").ServerResponse,
    status(code: number) {
      statusCode = code;
      return resCtx;
    },
    setHeader(name: string, value: string | number | readonly string[]) {
      const v = Array.isArray(value) ? value.join(", ") : String(value);
      res.writeHeader(name, v);
      return resCtx;
    },
    json(data: unknown) {
      if (headersSent) return;
      headersSent = true;
      res.cork(() => {
        res.writeStatus(`${statusCode} ${statusText(statusCode)}`);
        res.writeHeader("Content-Type", "application/json; charset=utf-8");
        res.end(JSON.stringify(data));
        emitFinish();
      });
    },
    sendPrepared(body: Buffer | string, contentType = "application/json; charset=utf-8") {
      if (headersSent) return;
      headersSent = true;
      const buf = typeof body === "string" ? Buffer.from(body, "utf8") : body;
      res.cork(() => {
        res.writeStatus(`${statusCode} ${statusText(statusCode)}`);
        res.writeHeader("Content-Type", contentType);
        res.end(buf);
        emitFinish();
      });
    },
    text(data: string) {
      if (headersSent) return;
      headersSent = true;
      res.cork(() => {
        res.writeStatus(`${statusCode} ${statusText(statusCode)}`);
        res.writeHeader("Content-Type", "text/plain; charset=utf-8");
        res.end(data);
        emitFinish();
      });
    },
    redirect(url: string, code = 302) {
      if (headersSent) return resCtx;
      headersSent = true;
      res.cork(() => {
        res.writeStatus(`${code} ${statusText(code)}`);
        res.writeHeader("Location", url);
        res.end();
        emitFinish();
      });
      return resCtx;
    },
    error(err: unknown) {
      const payload = formatError(err);
      if (headersSent) return;
      headersSent = true;
      res.cork(() => {
        res.writeStatus(`${payload.statusCode} ${statusText(payload.statusCode)}`);
        res.writeHeader("Content-Type", "application/json; charset=utf-8");
        res.end(JSON.stringify(payload));
        emitFinish();
      });
    },
    end() {
      if (headersSent) return;
      headersSent = true;
      res.cork(() => {
        res.writeStatus(`${statusCode} ${statusText(statusCode)}`);
        res.end();
        emitFinish();
      });
    },
    async stream(iterable: AsyncIterable<string | Buffer>) {
      if (headersSent) return;
      res.writeStatus(`${statusCode} ${statusText(statusCode)}`);
      res.writeHeader("Transfer-Encoding", "chunked");
      res.writeHeader("Content-Type", "text/plain; charset=utf-8");
      headersSent = true;
      for await (const chunk of iterable) {
        const buf = typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk;
        res.write(buf);
      }
      res.end();
      emitFinish();
    },
    etag(hash: string) {
      res.writeHeader("ETag", hash.startsWith('"') ? hash : `"${hash}"`);
      return resCtx;
    },
    async download(filePath: string, filename?: string) {
      if (headersSent) return;
      try {
        const name = filename ?? path.basename(filePath);
        const safe = name.replace(/[^\w.-]/g, "_");
        const stream = fs.createReadStream(filePath);
        const chunks: Buffer[] = [];
        for await (const c of stream) chunks.push(c as Buffer);
        const body = Buffer.concat(chunks);
        headersSent = true;
        res.cork(() => {
          res.writeStatus("200 OK");
          res.writeHeader("Content-Disposition", `attachment; filename="${safe}"`);
          res.end(body);
          emitFinish();
        });
      } catch {
        if (!headersSent) {
          headersSent = true;
          res.cork(() => {
            res.writeStatus("404 Not Found");
            res.writeHeader("Content-Type", "application/json");
            res.end(Buffer.from('{"message":"Not Found","statusCode":404}', "utf8"));
            emitFinish();
          });
        }
      }
    },
  };
  return resCtx;
}

function statusText(code: number): string {
  const map: Record<number, string> = {
    200: "OK",
    201: "Created",
    204: "No Content",
    400: "Bad Request",
    401: "Unauthorized",
    403: "Forbidden",
    404: "Not Found",
    408: "Request Timeout",
    413: "Payload Too Large",
    500: "Internal Server Error",
  };
  return map[code] ?? "OK";
}

export { parseBody };
