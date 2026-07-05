/**
 * Compression middleware: gzip response body when Accept-Encoding: gzip and size > threshold.
 * Installs a cooperative transform hook on the response context (works on both
 * uWS and Node engines); does not rely on res.raw.end existing.
 */

import * as zlib from "node:zlib";
import type { Middleware } from "../types.js";

export interface CompressOptions {
  /** Minimum body size in bytes to compress (default: 1024) */
  threshold?: number;
}

interface CompressibleResponse {
  onBeforeEnd?: (body: Buffer) => Buffer;
  setHeader(name: string, value: string | number | readonly string[]): unknown;
}

export function compress(options: CompressOptions = {}): Middleware {
  const threshold = options.threshold ?? 1024;

  return (req, res, next) => {
    const acceptEncoding = (req.headers["accept-encoding"] ?? "").toLowerCase();
    if (!acceptEncoding.includes("gzip")) return next();

    const resCtx = res as unknown as CompressibleResponse;
    const prev = resCtx.onBeforeEnd;
    resCtx.onBeforeEnd = (buf: Buffer): Buffer => {
      if (buf.length < threshold) {
        return prev ? prev(buf) : buf;
      }
      // Synchronous gzip for already-buffered terminal bodies (json/text/sendPrepared/download).
      // uWS auto-sets Content-Length from the body passed to res.end(), so only set the encoding.
      const compressed = zlib.gzipSync(buf);
      resCtx.setHeader("Content-Encoding", "gzip");
      return prev ? prev(compressed) : compressed;
    };
    return next();
  };
}
