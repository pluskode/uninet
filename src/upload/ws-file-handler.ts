/**
 * WS file upload: receive file chunks over WebSocket (prefer WS, fallback HTTP).
 * Client sends: file:start { filename, mimetype }, file:chunk { data: base64 }, file:end {}.
 * Pure Node; no extra deps.
 */

import * as fs from "node:fs";
import * as path from "node:path";
import type { WsSocketExtended } from "../types.js";

export interface WsFileUploadOptions {
  directory?: string;
  prefix?: string;
  sizeLimit?: number;
  baseDir?: string;
}

const DEFAULT_OPTIONS = {
  directory: "files",
  prefix: "wsfile",
  sizeLimit: 10 * 1024 * 1024,
  baseDir: process.cwd(),
};

export function createWsFileReceiver(options: WsFileUploadOptions = {}) {
  const opts = { ...DEFAULT_OPTIONS, ...options };
  const uploadDir = path.isAbsolute(opts.directory)
    ? opts.directory
    : path.join(opts.baseDir, "uploads", opts.directory);

  if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });
  const urlPrefix = `/uploads/${opts.directory}`;

  return (ws: WsSocketExtended, packet: { type?: string; filename?: string; mimetype?: string; data?: string }) => {
    const state = (ws as unknown as { _uploadState?: { path: string; size: number } })._uploadState;
    if (packet.type === "file:start") {
      const filename = packet.filename ?? "upload";
      const ext = path.extname(filename) || "";
      const uniqueName = `${opts.prefix}-${Date.now()}${ext}`;
      const filePath = path.join(uploadDir, uniqueName);
      (ws as unknown as { _uploadState?: { path: string; size: number } })._uploadState = {
        path: filePath,
        size: 0,
      };
      return;
    }
    if (packet.type === "file:chunk" && state && packet.data) {
      const buf = Buffer.from(packet.data, "base64");
      state.size += buf.length;
      if (state.size > opts.sizeLimit) {
        try {
          fs.unlinkSync(state.path);
        } catch {
          // ignore
        }
        delete (ws as unknown as { _uploadState?: unknown })._uploadState;
        return;
      }
      fs.appendFileSync(state.path, buf);
      return;
    }
    if (packet.type === "file:end" && state) {
      const url = `${urlPrefix}/${path.basename(state.path)}`;
      delete (ws as unknown as { _uploadState?: unknown })._uploadState;
      ws.emit("file:done", { url });
    }
  };
}
