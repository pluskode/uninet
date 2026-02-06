/**
 * Compression middleware: gzip response body when Accept-Encoding: gzip and size > threshold.
 */

import * as zlib from "node:zlib";
import type { Middleware } from "../types.js";

export interface CompressOptions {
  /** Minimum body size in bytes to compress (default: 1024) */
  threshold?: number;
}

export function compress(options: CompressOptions = {}): Middleware {
  const threshold = options.threshold ?? 1024;

  return (req, res, next) => {
    const acceptEncoding = (req.headers["accept-encoding"] ?? "").toLowerCase();
    if (!acceptEncoding.includes("gzip")) return next();

    const raw = res.raw;
    const originalEnd = raw.end.bind(raw);
    (raw as { end: (chunk?: unknown, enc?: unknown, cb?: () => void) => typeof raw }).end = function (
      chunk?: unknown,
      encodingOrCb?: unknown,
      cb?: () => void
    ): typeof raw {
      const callback = typeof encodingOrCb === "function" ? encodingOrCb : cb;
      const enc = typeof encodingOrCb === "string" ? encodingOrCb : undefined;
      if (chunk == null) {
        return originalEnd(chunk, enc as BufferEncoding, callback as (() => void) | undefined) as typeof raw;
      }
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string, (enc as BufferEncoding) || "utf8");
      if (buf.length < threshold) {
        return originalEnd(chunk, enc as BufferEncoding, callback as (() => void) | undefined) as typeof raw;
      }
      zlib.gzip(buf, (err, compressed) => {
        if (err) {
          originalEnd(chunk, enc as BufferEncoding, callback as (() => void) | undefined);
          return;
        }
        raw.setHeader("Content-Encoding", "gzip");
        raw.setHeader("Content-Length", String(compressed.length));
        originalEnd(compressed, callback as (() => void) | undefined);
      });
      return raw;
    };
    return next();
  };
}
