/**
 * Request/Response context creation from Node.js IncomingMessage and ServerResponse.
 * Minimal allocations; headers parsed once.
 */

import * as fs from "node:fs";
import * as path from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { RequestContext, ResponseContext, QueryRecord } from "../types.js";
import { formatError } from "./errors.js";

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

function headersToRecord(raw: IncomingMessage["headers"]): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw) return out;
  for (const [k, v] of Object.entries(raw)) {
    if (v === undefined) continue;
    out[k.toLowerCase()] = Array.isArray(v) ? v.join(", ") : String(v);
  }
  return out;
}

/** Lazy request context: headers and query computed on first access to reduce work when unused. */
export function createRequestContext(
  raw: IncomingMessage,
  pathOnly: string,
  params: Record<string, string> = {},
  searchOverride?: string,
  methodOverride?: string
): RequestContext {
  const search = searchOverride ?? (() => {
    const u = raw.url ?? "/";
    return u.includes(QUERY_SEP) ? u.slice(u.indexOf(QUERY_SEP)) : "";
  })();
  const url = pathOnly + search;
  const method = methodOverride ?? (raw.method ?? "GET").toUpperCase();
  let _headers: Record<string, string> | null = null;
  let _query: QueryRecord | null = null;
  return {
    method,
    url,
    path: pathOnly,
    get headers() {
      if (_headers === null) _headers = headersToRecord(raw.headers);
      return _headers;
    },
    get query() {
      if (_query === null) _query = parseQuery(search);
      return _query;
    },
    params,
    body: undefined,
    bodyStream: raw,
    raw,
  };
}

export function createResponseContext(raw: ServerResponse): ResponseContext {
  let statusCode = 200;
  const res: ResponseContext = {
    raw,
    status(code: number) {
      statusCode = code;
      raw.statusCode = code;
      return res;
    },
    setHeader(name: string, value: string | number | readonly string[]) {
      raw.setHeader(name, Array.isArray(value) ? value : String(value));
      return res;
    },
    json(data: unknown) {
      if (!raw.headersSent) {
        raw.statusCode = statusCode;
        raw.setHeader("Content-Type", "application/json; charset=utf-8");
      }
      raw.end(JSON.stringify(data));
    },
    sendPrepared(body: Buffer | string, contentType = "application/json; charset=utf-8") {
      if (!raw.headersSent) {
        raw.statusCode = statusCode;
        raw.setHeader("Content-Type", contentType);
      }
      raw.end(body);
    },
    text(data: string) {
      if (!raw.headersSent) {
        raw.statusCode = statusCode;
        raw.setHeader("Content-Type", "text/plain; charset=utf-8");
      }
      raw.end(data);
    },
    redirect(url: string, code = 302) {
      raw.statusCode = code;
      raw.setHeader("Location", url);
      raw.end();
      return res;
    },
    error(err: unknown) {
      const payload = formatError(err);
      if (!raw.headersSent) {
        raw.statusCode = payload.statusCode;
        raw.setHeader("Content-Type", "application/json; charset=utf-8");
      }
      raw.end(JSON.stringify(payload));
    },
    end() {
      raw.end();
    },
    async stream(iterable: AsyncIterable<string | Buffer>) {
      if (raw.headersSent) return;
      raw.statusCode = statusCode;
      raw.setHeader("Transfer-Encoding", "chunked");
      for await (const chunk of iterable) {
        const buf = typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk;
        raw.write(buf);
      }
      raw.end();
    },
    etag(hash: string) {
      raw.setHeader("ETag", hash.startsWith('"') ? hash : `"${hash}"`);
      return res;
    },
    async download(filePath: string, filename?: string) {
      if (raw.headersSent) return;
      try {
        const name = filename ?? path.basename(filePath);
        const safe = name.replace(/[^\w.-]/g, "_");
        raw.statusCode = 200;
        raw.setHeader("Content-Disposition", `attachment; filename="${safe}"`);
        const stream = fs.createReadStream(filePath);
        await new Promise<void>((resolve, reject) => {
          stream.on("error", reject);
          raw.on("finish", () => resolve());
          stream.pipe(raw);
        });
      } catch (err) {
        if (!raw.headersSent) {
          raw.statusCode = 404;
          raw.setHeader("Content-Type", "application/json");
          raw.end(Buffer.from('{"message":"Not Found","statusCode":404}', "utf8"));
        }
      }
    },
  };
  return res;
}
