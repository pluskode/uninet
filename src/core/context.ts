import * as fs from "node:fs";
import * as path from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { RequestContext, ResponseContext, QueryRecord } from "../types.js";
import { formatError } from "./errors.js";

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

function headersToRecord(raw: IncomingMessage["headers"]): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw) return out;
  for (const [k, v] of Object.entries(raw)) {
    if (v === undefined) continue;
    out[k.toLowerCase()] = Array.isArray(v) ? v.join(", ") : String(v);
  }
  return out;
}

class RequestContextImpl implements RequestContext {
  private _headers: Record<string, string> | null = null;
  private _query: QueryRecord | null = null;
  body: unknown = undefined;

  constructor(
    public raw: IncomingMessage,
    public path: string,
    public params: Record<string, string>,
    private _search: string,
    public method: string
  ) {}

  get url() {
    return this.path + this._search;
  }

  get headers() {
    if (this._headers === null) {
      this._headers = headersToRecord(this.raw.headers);
    }
    return this._headers;
  }

  get query() {
    if (this._query === null) {
      this._query = parseQuery(this._search);
    }
    return this._query;
  }

  set query(val) {
    this._query = val;
  }

  get bodyStream() {
    return this.raw;
  }
}

class ResponseContextImpl implements ResponseContext {
  statusCode = 200;

  constructor(public raw: ServerResponse) {}

  status(code: number) {
    this.statusCode = code;
    this.raw.statusCode = code;
    return this;
  }

  setHeader(name: string, value: string | number | readonly string[]) {
    this.raw.setHeader(name, Array.isArray(value) ? value : String(value));
    return this;
  }

  json(data: unknown) {
    if (!this.raw.headersSent) {
      this.raw.statusCode = this.statusCode;
      this.raw.setHeader("Content-Type", "application/json; charset=utf-8");
    }
    this.raw.end(JSON.stringify(data));
  }

  sendPrepared(body: Buffer | string, contentType = "application/json; charset=utf-8") {
    if (!this.raw.headersSent) {
      this.raw.statusCode = this.statusCode;
      this.raw.setHeader("Content-Type", contentType);
    }
    this.raw.end(body);
  }

  text(data: string) {
    if (!this.raw.headersSent) {
      this.raw.statusCode = this.statusCode;
      this.raw.setHeader("Content-Type", "text/plain; charset=utf-8");
    }
    this.raw.end(data);
  }

  redirect(url: string, code = 302) {
    this.raw.statusCode = code;
    this.raw.setHeader("Location", url);
    this.raw.end();
    return this;
  }

  error(err: unknown) {
    const payload = formatError(err);
    if (!this.raw.headersSent) {
      this.raw.statusCode = payload.statusCode;
      this.raw.setHeader("Content-Type", "application/json; charset=utf-8");
    }
    this.raw.end(JSON.stringify(payload));
  }

  end() {
    this.raw.end();
  }

  async stream(iterable: AsyncIterable<string | Buffer>) {
    if (this.raw.headersSent) return;
    this.raw.statusCode = this.statusCode;
    this.raw.setHeader("Transfer-Encoding", "chunked");
    for await (const chunk of iterable) {
      const buf = typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk;
      this.raw.write(buf);
    }
    this.raw.end();
  }

  etag(hash: string) {
    this.raw.setHeader("ETag", hash.startsWith('"') ? hash : `"${hash}"`);
    return this;
  }

  async download(filePath: string, filename?: string) {
    if (this.raw.headersSent) return;
    try {
      const name = filename ?? path.basename(filePath);
      const safe = name.replace(/[^\w.-]/g, "_");
      this.raw.statusCode = 200;
      this.raw.setHeader("Content-Disposition", `attachment; filename="${safe}"`);
      const stream = fs.createReadStream(filePath);
      await new Promise<void>((resolve, reject) => {
        stream.on("error", reject);
        this.raw.on("finish", () => resolve());
        stream.pipe(this.raw);
      });
    } catch {
      if (!this.raw.headersSent) {
        this.raw.statusCode = 404;
        this.raw.setHeader("Content-Type", "application/json");
        this.raw.end(Buffer.from('{"message":"Not Found","statusCode":404}', "utf8"));
      }
    }
  }
}

export function createRequestContext(
  raw: IncomingMessage,
  pathOnly: string,
  params: Record<string, string> = {},
  search = "",
  method = "GET"
): RequestContext {
  return new RequestContextImpl(raw, pathOnly, params, search, method);
}

export function createResponseContext(raw: ServerResponse): ResponseContext {
  return new ResponseContextImpl(raw);
}
