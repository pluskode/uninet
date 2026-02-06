/**
 * Built-in upload middleware: dependency-free, multipart parse + disk storage.
 * No multer; pure Node (Buffer + fs) for high throughput. Naming: createUpload, single/array/fields.
 */

import * as fs from "node:fs";
import * as path from "node:path";
import type { Middleware, RequestContext, ResponseContext } from "../types.js";
import { parseMultipart } from "./multipart.js";

const MIME_PATTERNS: Record<string, RegExp> = {
  image: /^image\//,
  pdf: /pdf$/,
  doc: /(msword|vnd\.openxmlformats|officedocument)/,
  video: /^video\//,
};

export interface UploadField {
  name: string;
  maxCount: number;
}

export interface CreateUploadOptions {
  /** Filename prefix (e.g. "file" → file-1234567890.jpg) */
  prefix?: string;
  /** Directory under uploads (e.g. "avatars" → uploads/avatars) */
  directory?: string;
  /** When true, serve uploaded files at GET /uploads/:dir/:file */
  serveStatic?: boolean;
  /** Max file size in bytes (default 5MB) */
  sizeLimit?: number;
  /** Field name for single/array upload */
  fieldName?: string;
  /** Allow multiple files on same field */
  multiple?: boolean;
  /** Max files when multiple (default 3) */
  maxCount?: number;
  /** Allowed MIME patterns: "image" | "pdf" | "doc" | "video" */
  allowedTypes?: string[];
  /** Multi-field config: [{ name, maxCount }] */
  fields?: UploadField[] | null;
  /** Base dir for uploads (default process.cwd()) */
  baseDir?: string;
}

const DEFAULT_OPTIONS: Required<Omit<CreateUploadOptions, "fields" | "baseDir">> & {
  fields: UploadField[] | null;
  baseDir: string;
} = {
  prefix: "file",
  directory: "files",
  serveStatic: false,
  sizeLimit: 5 * 1024 * 1024,
  fieldName: "file",
  multiple: false,
  maxCount: 3,
  allowedTypes: [],
  fields: null,
  baseDir: process.cwd(),
};

function ensureDir(dir: string): void {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

function fileFilter(mimetype: string, allowedTypes: string[]): boolean {
  if (allowedTypes.length === 0) return true;
  const m = mimetype.toLowerCase();
  for (const t of allowedTypes) {
    const re = MIME_PATTERNS[t];
    if (re?.test(m)) return true;
  }
  return false;
}

export function createUpload(options: CreateUploadOptions = {}): Middleware {
  const opts = { ...DEFAULT_OPTIONS, ...options };
  const uploadDir = path.isAbsolute(opts.directory)
    ? opts.directory
    : path.join(opts.baseDir, "uploads", opts.directory);
  ensureDir(uploadDir);
  const urlPrefix = `/uploads/${opts.directory}`;

  const uploadsBase = path.join(opts.baseDir, "uploads");
  const MIME: Record<string, string> = {
    ".html": "text/html", ".js": "application/javascript", ".json": "application/json",
    ".css": "text/css", ".ico": "image/x-icon", ".png": "image/png", ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg", ".gif": "image/gif", ".svg": "image/svg+xml",
    ".woff": "font/woff", ".woff2": "font/woff2", ".txt": "text/plain", ".pdf": "application/pdf",
  };

  return async (req: RequestContext, res: ResponseContext, next: () => Promise<void>) => {
    if (opts.serveStatic && req.method === "GET" && req.path?.startsWith("/uploads/")) {
      const suffix = req.path.slice("/uploads/".length);
      const [dir, ...fileParts] = suffix.split("/");
      const file = fileParts.join("/");
      if (dir && file && !dir.includes("..") && !file.includes("..")) {
        const filePath = path.join(uploadsBase, dir, file);
        const realPath = path.resolve(filePath);
        if (realPath.startsWith(path.resolve(uploadsBase))) {
          try {
            const stat = fs.statSync(realPath);
            if (stat.isFile()) {
              const ext = path.extname(file).toLowerCase();
              res.setHeader("Content-Type", MIME[ext] ?? "application/octet-stream");
              const stream = fs.createReadStream(realPath);
              stream.pipe(res.raw);
              return;
            }
          } catch {
            /* fall through to next */
          }
        }
      }
    }
    const contentType = req.headers["content-type"] ?? "";
    if (!contentType.includes("multipart/form-data")) return next();
    const raw = req.body;
    if (!Buffer.isBuffer(raw)) return next();
    const parts = parseMultipart(raw, contentType);
    const body: Record<string, string | string[]> = {};
    const filesByField: Record<string, string[]> = {};
    const originalNamesByField: Record<string, string[]> = {};

    for (const part of parts) {
      if (part.filename) {
        if (!fileFilter(part.mimetype, opts.allowedTypes)) {
          res.status(400).json({
            success: false,
            error: `Invalid file type. Allowed: ${opts.allowedTypes.join(", ") || "any"}`,
          });
          return;
        }
        if (part.data.length > opts.sizeLimit) {
          res.status(400).json({
            success: false,
            error: "File too large",
          });
          return;
        }
        const ext = path.extname(part.filename) || "";
        const uniqueName = `${opts.prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 9)}${ext}`;
        const filePath = path.join(uploadDir, uniqueName);
        fs.writeFileSync(filePath, part.data);
        const url = `${urlPrefix}/${uniqueName}`;
        if (!filesByField[part.name]) {
          filesByField[part.name] = [];
          originalNamesByField[part.name] = [];
        }
        const arr = filesByField[part.name];
        const origArr = originalNamesByField[part.name];
        const maxForField = opts.fields
          ? opts.fields.find((f) => f.name === part.name)?.maxCount ?? opts.maxCount
          : opts.multiple
            ? opts.maxCount
            : 1;
        if (arr.length >= maxForField) continue;
        arr.push(url);
        origArr.push(part.filename);
      } else {
        const val = part.data.toString("utf8");
        if (body[part.name] === undefined) body[part.name] = val;
        else if (Array.isArray(body[part.name])) (body[part.name] as string[]).push(val);
        else body[part.name] = [body[part.name] as string, val];
      }
    }

    req.body = body;
    if (opts.fields && opts.fields.length > 0) {
      req.files = filesByField;
      req.originalFilenames = Object.values(originalNamesByField).flat();
    } else if (opts.multiple) {
      req.files = filesByField[opts.fieldName] ?? [];
      req.originalFilenames = originalNamesByField[opts.fieldName] ?? [];
    } else {
      const arr = filesByField[opts.fieldName];
      req.files = arr && arr.length > 0 ? [arr[0]] : [];
      req.originalFilenames = (originalNamesByField[opts.fieldName] ?? []).slice(0, 1);
    }
    return next();
  };
}
