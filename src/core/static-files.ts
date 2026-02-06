/**
 * Static file serving middleware: serve files from a directory under a route prefix.
 * Safe path (no directory traversal); optional etag.
 */

import * as fs from "node:fs";
import * as path from "node:path";
import type { Middleware } from "../types.js";

export interface StaticFilesOptions {
  /** Route prefix (e.g. '/public') — only GET requests under this path are served */
  routePrefix: string;
  /** Directory on disk (e.g. path.join(__dirname, 'public')) */
  directory: string;
  /** Send etag header (default: true) */
  etag?: boolean;
  /** SPA mode: when file not found, serve index.html (client-side routing) */
  spa?: boolean;
}

const MIME: Record<string, string> = {
  ".html": "text/html",
  ".js": "application/javascript",
  ".json": "application/json",
  ".css": "text/css",
  ".ico": "image/x-icon",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".txt": "text/plain",
};

function getContentType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  return MIME[ext] ?? "application/octet-stream";
}

export function createStatic(options: StaticFilesOptions): Middleware {
  const { routePrefix, directory, etag = true, spa = false } = options;
  const prefix = routePrefix.endsWith("/") ? routePrefix : routePrefix + "/";
  const dirResolved = path.resolve(directory);

  return async (req, res, next) => {
    if (req.method !== "GET" && req.method !== "HEAD") return next();
    if (!req.path.startsWith(prefix) && req.path !== routePrefix) return next();

    const suffix = req.path === routePrefix ? "" : req.path.slice(prefix.length);
    const decoded = decodeURIComponent(suffix);
    if (decoded.includes("..")) {
      res.status(400).json({ message: "Bad Request", statusCode: 400 });
      return;
    }

    const filePath = path.join(dirResolved, decoded || "index.html");
    const realPath = path.resolve(filePath);
    if (!realPath.startsWith(dirResolved)) {
      res.status(403).json({ message: "Forbidden", statusCode: 403 });
      return;
    }

    let stat: fs.Stats;
    try {
      stat = fs.statSync(realPath);
    } catch {
      if (spa) {
        const index = path.join(dirResolved, "index.html");
        try {
          const indexStat = fs.statSync(index);
          if (indexStat.isFile()) {
            const content = fs.readFileSync(index);
            res.setHeader("Content-Type", "text/html");
            if (etag) res.setHeader("ETag", `"${indexStat.size}-${indexStat.mtimeMs}"`);
            res.raw.end(content);
            return;
          }
        } catch {
          // no index.html
        }
      }
      return next();
    }

    if (stat.isDirectory()) {
      const index = path.join(realPath, "index.html");
      try {
        const indexStat = fs.statSync(index);
        if (indexStat.isFile()) {
          const content = fs.readFileSync(index);
          res.setHeader("Content-Type", getContentType(index));
          if (etag) res.setHeader("ETag", `"${indexStat.size}-${indexStat.mtimeMs}"`);
          res.raw.end(content);
          return;
        }
      } catch {
        // no index.html
      }
      res.status(403).json({ message: "Forbidden", statusCode: 403 });
      return;
    }

    const contentType = getContentType(realPath);
    res.setHeader("Content-Type", contentType);
    if (etag) res.setHeader("ETag", `"${stat.size}-${stat.mtimeMs}"`);
    const stream = fs.createReadStream(realPath);
    stream.pipe(res.raw);
  };
}
