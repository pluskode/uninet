/**
 * Bridge uWS HttpRequest/HttpResponse to uninet RequestContext/ResponseContext.
 * Under the hood only — same API for users.
 *
 * Headers are buffered and flushed in the correct uWS order
 * (writeStatus -> writeHeader -> end) inside res.cork(). This preserves
 * res.status() codes set by handlers even when middleware calls setHeader
 * first (uWS would otherwise auto-write "200 OK" on the first writeHeader).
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
      if (out[k] === undefined) out[k] = "";
      else if (Array.isArray(out[k])) (out[k] as string[]).push("");
      else out[k] = [out[k] as string, ""];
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
    const out: Record<string, string | string[]> = {};
    for (const part of str.split("&")) {
      const eq = part.indexOf("=");
      const k = decodeURIComponent(part.slice(0, eq).replace(/\+/g, " "));
      const v = eq === -1 ? "" : decodeURIComponent(part.slice(eq + 1).replace(/\+/g, " "));
      if (out[k] === undefined) out[k] = v;
      else if (Array.isArray(out[k])) out[k].push(v);
      else out[k] = [out[k], v];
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
  endWithoutBody(reportedContentLength?: number, closeConnection?: boolean): UwsHttpResponse;
  tryEnd(fullBodyOrChunk: string | ArrayBuffer | Uint8Array, totalSize: number): [boolean, boolean];
  onData(handler: (chunk: ArrayBuffer, isLast: boolean) => void): UwsHttpResponse;
  onAborted(handler: () => void): UwsHttpResponse;
  onWritable(handler: (offset: number) => boolean): UwsHttpResponse;
  cork(cb: () => void): UwsHttpResponse;
  getWriteOffset(): number;
  close(): UwsHttpResponse;
}

/** Request context for uWS: snap all request data synchronously (uWS invalidates req after await). */
export function createRequestContextFromUws(
  req: UwsHttpRequest,
  pathOnly: string,
  params: Record<string, string>,
  searchOverride?: string,
  methodOverride?: string
): RequestContext {
  const search = searchOverride ?? (() => {
    const u = req.getUrl() || "/";
    return u.includes(QUERY_SEP) ? u.slice(u.indexOf(QUERY_SEP)) : "";
  })();
  const url = pathOnly + search;
  const method = methodOverride ?? (req.getMethod() || "GET").toUpperCase();
  const headers: Record<string, string> = {};
  req.forEach((k, v) => {
    headers[k.toLowerCase()] = v;
  });
  const query = parseQuery(search);
  return {
    method,
    url,
    path: pathOnly,
    headers,
    query,
    params,
    body: undefined,
    raw: req as unknown as import("node:http").IncomingMessage,
  };
}

const STATUS_TEXT: Record<number, string> = {
  200: "OK",
  201: "Created",
  202: "Accepted",
  204: "No Content",
  301: "Moved Permanently",
  302: "Found",
  304: "Not Modified",
  400: "Bad Request",
  401: "Unauthorized",
  403: "Forbidden",
  404: "Not Found",
  405: "Method Not Allowed",
  408: "Request Timeout",
  409: "Conflict",
  413: "Payload Too Large",
  415: "Unsupported Media Type",
  422: "Unprocessable Entity",
  429: "Too Many Requests",
  500: "Internal Server Error",
  502: "Bad Gateway",
  503: "Service Unavailable",
  504: "Gateway Timeout",
};

function statusLine(code: number): string {
  const text = STATUS_TEXT[code];
  if (text) return `${code} ${text}`;
  return `${code} OK`;
}

function toBuffer(chunk: unknown): Buffer {
  if (typeof chunk === "string") return Buffer.from(chunk, "utf8");
  if (Buffer.isBuffer(chunk)) return chunk;
  if (chunk instanceof ArrayBuffer) return Buffer.from(chunk);
  if (ArrayBuffer.isView(chunk)) return Buffer.from(chunk as Uint8Array);
  return Buffer.alloc(0);
}

export type UwsResponseContext = ResponseContext & {
  _abort: () => void;
  onBeforeEnd?: (body: Buffer) => Buffer;
};

export function createResponseContextFromUws(res: UwsHttpResponse): UwsResponseContext {
  let statusCode = 200;
  let headersFlushed = false;
  let ended = false;
  let aborted = false;
  let onBeforeEnd: ((body: Buffer) => Buffer) | undefined;
  const headers = new Map<string, string[]>();
  const finishCallbacks: Array<() => void> = [];

  function emitFinish() {
    for (const f of finishCallbacks) {
      try {
        f();
      } catch {
        /* ignore listener errors */
      }
    }
  }

  function setHeaderImpl(name: string, value: string | number | readonly string[]): void {
    if (ended || aborted) return;
    const lower = name.toLowerCase();
    const v = Array.isArray(value) ? value.map(String) : [String(value)];
    headers.set(lower, v);
  }

  function getHeaderImpl(name: string): string | string[] | undefined {
    const vals = headers.get(name.toLowerCase());
    if (!vals || vals.length === 0) return undefined;
    return vals.length > 1 ? vals : vals[0];
  }

  function flushHeaders(): void {
    if (headersFlushed || aborted) return;
    headersFlushed = true;
    res.writeStatus(statusLine(statusCode));
    for (const [name, vals] of headers) {
      for (const v of vals) res.writeHeader(name, v);
    }
  }

  function respondNoBody(): void {
    if (aborted || ended) return;
    ended = true;
    res.cork(() => {
      flushHeaders();
      res.end();
      emitFinish();
    });
  }

  function respondBuf(buf: Buffer): void {
    if (aborted || ended) return;
    let body = buf;
    if (onBeforeEnd) {
      try {
        body = onBeforeEnd(buf);
      } catch {
        body = buf;
      }
    }
    ended = true;
    res.cork(() => {
      flushHeaders();
      res.end(body);
      emitFinish();
    });
  }

  function rawWrite(buf: Buffer): boolean {
    if (aborted || ended) return false;
    let ok = false;
    res.cork(() => {
      flushHeaders();
      ok = res.write(buf);
    });
    return ok && !aborted;
  }

  const raw = {
    get headersSent() {
      return headersFlushed || ended;
    },
    get statusCode() {
      return statusCode;
    },
    set statusCode(code: number) {
      statusCode = code;
    },
    writable: true,
    setHeader(name: string, value: string | number | readonly string[]) {
      setHeaderImpl(name, value);
      return raw;
    },
    getHeader(name: string): string | string[] | undefined {
      return getHeaderImpl(name);
    },
    removeHeader(name: string) {
      headers.delete(name.toLowerCase());
      return raw;
    },
    write(chunk: unknown): boolean {
      if (aborted || ended) return false;
      return rawWrite(toBuffer(chunk));
    },
    end(chunk?: unknown) {
      if (aborted || ended) return raw;
      if (chunk !== undefined && chunk !== null && chunk !== "") {
        respondBuf(toBuffer(chunk));
      } else {
        respondNoBody();
      }
      return raw;
    },
    on(ev: string, fn: () => void) {
      if (ev === "finish" || ev === "close") finishCallbacks.push(fn);
      return raw;
    },
    once(ev: string, fn: () => void) {
      if (ev === "finish" || ev === "close") {
        const wrapped = () => {
          finishCallbacks.splice(finishCallbacks.indexOf(wrapped), 1);
          try {
            fn();
          } catch {
            /* ignore */
          }
        };
        finishCallbacks.push(wrapped);
      }
      return raw;
    },
    emit() {
      return false;
    },
    removeListener(_ev: string, _fn: () => void) {
      return raw;
    },
  };

  const resCtx = {
    raw: raw as unknown as import("node:http").ServerResponse,
    status(code: number) {
      statusCode = code;
      return resCtx;
    },
    setHeader(name: string, value: string | number | readonly string[]) {
      setHeaderImpl(name, value);
      return resCtx;
    },
    json(data: unknown) {
      if (aborted || ended) return;
      setHeaderImpl("Content-Type", "application/json; charset=utf-8");
      respondBuf(Buffer.from(JSON.stringify(data), "utf8"));
    },
    sendPrepared(body: Buffer | string, contentType = "application/json; charset=utf-8") {
      if (aborted || ended) return;
      setHeaderImpl("Content-Type", contentType);
      const buf = typeof body === "string" ? Buffer.from(body, "utf8") : body;
      respondBuf(buf);
    },
    text(data: string) {
      if (aborted || ended) return;
      setHeaderImpl("Content-Type", "text/plain; charset=utf-8");
      respondBuf(Buffer.from(data, "utf8"));
    },
    redirect(url: string, code = 302) {
      if (aborted || ended) return resCtx;
      statusCode = code;
      setHeaderImpl("Location", url);
      respondNoBody();
      return resCtx;
    },
    error(err: unknown) {
      if (aborted || ended) return;
      const payload = formatError(err);
      statusCode = payload.statusCode;
      setHeaderImpl("Content-Type", "application/json; charset=utf-8");
      respondBuf(Buffer.from(JSON.stringify(payload), "utf8"));
    },
    end() {
      respondNoBody();
    },
    async stream(iterable: AsyncIterable<string | Buffer>) {
      if (aborted || ended) return;
      setHeaderImpl("Transfer-Encoding", "chunked");
      try {
        for await (const chunk of iterable) {
          if (aborted) return;
          const buf = typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk;
          const ok = rawWrite(buf);
          if (!ok && !aborted) {
            await new Promise<void>((resolve) => {
              res.onWritable(() => {
                resolve();
                return true;
              });
            });
          }
        }
        if (aborted) return;
        ended = true;
        res.cork(() => {
          flushHeaders();
          res.end();
          emitFinish();
        });
      } catch {
        if (!aborted && !ended) {
          ended = true;
          try {
            res.close();
          } catch {
            /* ignore */
          }
          emitFinish();
        }
      }
    },
    etag(hash: string) {
      setHeaderImpl("ETag", hash.startsWith('"') ? hash : `"${hash}"`);
      return resCtx;
    },
    async download(filePath: string, filename?: string) {
      if (aborted || ended) return;
      try {
        const name = filename ?? path.basename(filePath);
        const safe = name.replace(/[^\w.-]/g, "_");
        const body = await fs.promises.readFile(filePath);
        if (aborted || ended) return;
        setHeaderImpl("Content-Disposition", `attachment; filename="${safe}"`);
        respondBuf(body);
      } catch {
        if (!aborted && !ended) {
          statusCode = 404;
          setHeaderImpl("Content-Type", "application/json");
          respondBuf(Buffer.from('{"message":"Not Found","statusCode":404}', "utf8"));
        }
      }
    },
    _abort() {
      aborted = true;
    },
    get onBeforeEnd() {
      return onBeforeEnd;
    },
    set onBeforeEnd(fn: ((body: Buffer) => Buffer) | undefined) {
      onBeforeEnd = fn;
    },
  } as UwsResponseContext;

  return resCtx;
}

export { parseBody };
