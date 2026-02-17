/**
 * uWS-backed server using local uws-core (no external dependency).
 */

/** Pre-allocated response bodies to avoid JSON.stringify on hot path */
const NOT_FOUND_BODY = Buffer.from('{"message":"Not Found","statusCode":404}', "utf8");
const PAYLOAD_TOO_LARGE_BODY = Buffer.from('{"message":"Payload Too Large","statusCode":413}', "utf8");

import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import * as path from "node:path";
import type { Router } from "../core/router.js";
import type { Middleware } from "../types.js";
import { runMiddleware } from "../core/middleware.js";
import { createRequestContextFromUws, createResponseContextFromUws, parseBody } from "./uws-bridge.js";
import { createSseStream } from "../sse/sse.js";
import type { WsNamespace } from "../types.js";
import type { WsNamespaceInternal } from "../ws/ws-namespace.js";
import type { HandleRpc } from "../ws/ws-server.js";
import type { RpcPayload } from "../ws/ws-rpc.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);

function loadUws(): unknown {
  // From dist/ (bundle) or dist/engine/ -> package root has src/uws-core
  const uwsPath = path.join(__dirname, "../src/uws-core/uws.js");
  return require(uwsPath);
}

function createSocketId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;
}

function serializeEvent(event: string, data?: unknown): string {
  return JSON.stringify({ type: event, data });
}

export interface UwsServerOptions {
  port: number;
  host: string;
  router: Router;
  middlewares: Middleware[];
  wsNamespaces: Map<string, WsNamespace>;
  timeout: number;
  maxBodySize?: number;
  pingInterval: number;
  recoveryBufferSize: number;
  handleRpc?: HandleRpc;
}

export interface UwsApp {
  close(): void;
  listen(host: string, port: number, cb: (listenSocket: unknown) => void): void;
}

export function createUwsServer(options: UwsServerOptions): UwsApp {
  const { port, host, router, middlewares, wsNamespaces, maxBodySize, handleRpc } = options;

  const uws = loadUws() as { App: () => UwsAppImpl };
  let uwsApp = uws.App();

  interface UwsReq {
    getUrl(): string;
    getMethod(): string;
    getHeader(k: string): string;
    forEach(cb: (k: string, v: string) => void): void;
  }

  interface UwsRes {
    writeStatus(s: string): UwsRes;
    writeHeader(k: string, v: string): UwsRes;
    write(chunk: string | ArrayBuffer | Uint8Array): boolean;
    end(body?: string | ArrayBuffer | Uint8Array, close?: boolean): UwsRes;
    onData(handler: (chunk: ArrayBuffer, isLast: boolean) => void): UwsRes;
    onAborted(handler: () => void): UwsRes;
    cork(cb: () => void): void;
  }

  interface UwsAppImpl {
    any: (p: string, h: (res: UwsRes, req: UwsReq) => void) => UwsAppImpl;
    ws: (p: string, b: UwsWsBehavior) => UwsAppImpl;
    listen: (port: number, host: string, cb: (token: unknown) => void) => UwsAppImpl;
    close: () => void;
  }

  interface UwsWsBehavior {
    upgrade?: (res: UwsRes, req: UwsReq, context: unknown) => void;
    open?: (ws: UwsWs) => void;
    message?: (ws: UwsWs, msg: ArrayBuffer, isBinary: boolean) => void;
    close?: (ws: UwsWs, code: number, msg: ArrayBuffer) => void;
  }

  interface UwsWs {
    send(data: string | ArrayBuffer, isBinary?: boolean): number;
    close(): void;
    getUserData(): { ext?: import("../types.js").WsSocketExtended };
  }

  // Register WS routes first
  for (const [wsPath, namespace] of wsNamespaces) {
    const match = router.match("WS", wsPath);
    if (!match || match.route.kind !== "ws") continue;
    const { handlers, params } = match;

    uwsApp = uwsApp.ws(wsPath, {
      upgrade(res: UwsRes, req: UwsReq, context: unknown) {
        const userData = { ext: undefined as import("../types.js").WsSocketExtended | undefined };
        (res as unknown as { upgrade: (ud: unknown, key: string, protocol: string, ext: string, ctx: unknown) => void }).upgrade(
          userData,
          req.getHeader("sec-websocket-key"),
          req.getHeader("sec-websocket-protocol"),
          req.getHeader("sec-websocket-extensions"),
          context
        );
      },
      open(ws: UwsWs) {
        const id = createSocketId();
        const ns = namespace as WsNamespaceInternal;

        const extended: import("../types.js").WsSocketExtended = {
          id,
          send(data: string | Buffer | ArrayBuffer | Buffer[]) {
            ws.send(typeof data === "string" ? data : (data as ArrayBuffer));
          },
          close() {
            ws.close();
          },
          on() {},
          get readyState() {
            return 1;
          },
          emit(event: string, data?: unknown) {
            ws.send(serializeEvent(event, data));
          },
          join(roomId: string) {
            ns._join(id, roomId);
          },
          leave(roomId: string) {
            ns._leave(id, roomId);
          },
          rooms() {
            return ns._getRooms(id);
          },
        };

        const ud = ws.getUserData();
        ud.ext = extended;
        ns._add(extended);

        const pathOnly = (ws as unknown as { url?: string }).url ?? wsPath;
        const reqCtx = createRequestContextFromUws(
          { getUrl: () => pathOnly, getMethod: () => "GET", getHeader: () => "", forEach: () => {} } as UwsReq,
          pathOnly,
          params
        );
        handlers.open?.(extended, reqCtx, namespace);
      },
      message(ws: UwsWs, message: ArrayBuffer, _isBinary: boolean) {
        const ud = ws.getUserData();
        const ext = ud.ext;
        if (!ext) return;

        const raw = Buffer.from(message);
        const str = raw.toString();
        if (str === "\u0001pong") return;

        try {
          const p = JSON.parse(str) as {
            type?: string;
            ackId?: string;
            lastEventId?: string;
            data?: unknown;
            requestId?: string;
            method?: string;
            path?: string;
            query?: Record<string, string | string[]>;
            headers?: Record<string, string>;
            body?: unknown;
            package?: string;
            version?: string;
          };
          if (p.type === "_ack") {
            (namespace as WsNamespaceInternal)._deliverAck(p.ackId!, p.data);
            return;
          }
          if (p.type === "_recover" && p.lastEventId != null) {
            const events = (namespace as WsNamespaceInternal)._getEventsAfter(p.lastEventId);
            for (const e of events) {
              ws.send(JSON.stringify(e));
            }
            return;
          }
          if (p.type === "__rpc" && handleRpc && p.requestId != null) {
            const payload: RpcPayload = {
              requestId: p.requestId,
              method: p.method ?? "GET",
              path: p.path ?? "/",
              query: p.query,
              headers: p.headers,
              body: p.body,
              package: p.package,
              version: p.version,
            };
            Promise.resolve(handleRpc(payload))
              .then((result) => {
                ws.send(
                  JSON.stringify({
                    type: "__rpc_response",
                    requestId: payload.requestId,
                    status: result.status,
                    headers: result.headers,
                    body: result.body,
                  })
                );
              })
              .catch((err) => {
                ws.send(
                  JSON.stringify({
                    type: "__rpc_response",
                    requestId: payload.requestId,
                    status: 500,
                    body: { message: err instanceof Error ? err.message : "Internal Server Error", statusCode: 500 },
                  })
                );
              });
            return;
          }
        } catch {
          /* not JSON */
        }
        handlers.message?.(ext, raw, namespace);
      },
      close(ws: UwsWs) {
        const ud = ws.getUserData();
        const ext = ud.ext;
        if (ext) {
          (namespace as WsNamespaceInternal)._remove(ext);
          handlers.close?.(ext);
        }
      },
    });
  }

  // HTTP handler - extract from req synchronously (uWS invalidates req after return)
  uwsApp = uwsApp.any("/*", (res: UwsRes, req: UwsReq) => {
    const url = req.getUrl() || "/";
    const qIdx = url.indexOf("?");
    const pathOnly = qIdx === -1 ? url : url.slice(0, qIdx);
    const search = qIdx === -1 ? "" : url.slice(qIdx);
    const method = (req.getMethod() || "GET").toUpperCase();
    const contentType = req.getHeader("content-type") ?? "";
    const contentLength = req.getHeader("content-length");

    res.onAborted(() => {});

    if (method === "OPTIONS") {
      if (middlewares.length === 0) {
        res.cork(() => {
          res.writeStatus("204 No Content");
          res.end();
        });
        return;
      }
      const reqCtx = createRequestContextFromUws(req, pathOnly, {}, search, method);
      const resCtx = createResponseContextFromUws(res);
      const final = () => {
        if (!(resCtx.raw as { headersSent?: boolean }).headersSent) {
          res.cork(() => {
            res.writeStatus("204 No Content");
            res.end();
          });
        }
      };
      runMiddleware(middlewares, reqCtx, resCtx, final);
      return;
    }

    const match = router.match(method, pathOnly);
    if (!match) {
      res.cork(() => {
        res.writeStatus("404 Not Found");
        res.writeHeader("Content-Type", "application/json");
        res.end(NOT_FOUND_BODY);
      });
      return;
    }

    const { route, params } = match;

    if (route.kind === "sse") {
      const reqCtx = createRequestContextFromUws(req, pathOnly, params, search, method);
      const resCtx = createResponseContextFromUws(res);
      res.writeStatus("200 OK");
      res.writeHeader("Content-Type", "text/event-stream");
      res.writeHeader("Cache-Control", "no-cache");
      res.writeHeader("Connection", "keep-alive");
      const stream = createSseStreamForUws(res);
      const final = () => {
        Promise.resolve(route.streamFactory(stream, reqCtx)).catch(() => {});
      };
      runMiddleware(middlewares, reqCtx, resCtx, final);
      return;
    }

    if (route.kind === "http") {
      const reqCtx = createRequestContextFromUws(req, pathOnly, params, search, method);
      const resCtx = createResponseContextFromUws(res);
      const handler = route.handler;
      const streamBody = route.streamBody === true;
      const bodySchema = route.bodySchema;
      const querySchema = route.querySchema;

      const runHandler = async (bodyBuf?: Buffer) => {
        if (bodyBuf !== undefined && !streamBody) {
          reqCtx.body = contentType.includes("multipart/form-data") ? bodyBuf : parseBody(bodyBuf, contentType);
        }
        const final = async () => {
          if ((resCtx.raw as { headersSent?: boolean }).headersSent) return;
          try {
            if (querySchema) {
              try {
                querySchema.parse(reqCtx.query);
              } catch (e) {
                const err = e as Error & { issues?: unknown[] };
                resCtx.status(400);
                resCtx.json({
                  message: "Validation failed",
                  errors: (Array.isArray(err.issues) ? err.issues : null) ?? [{ message: String(e) }],
                });
                return;
              }
            }
            if (bodySchema && reqCtx.body !== undefined) {
              try {
                reqCtx.body = bodySchema.parse(reqCtx.body);
              } catch (e) {
                const err = e as Error & { issues?: unknown[] };
                resCtx.status(400);
                resCtx.json({
                  message: "Validation failed",
                  errors: (Array.isArray(err.issues) ? err.issues : null) ?? [{ message: String(e) }],
                });
                return;
              }
            }
            await handler(reqCtx, resCtx);
            if (!(resCtx.raw as { headersSent?: boolean }).headersSent) resCtx.end();
          } catch (err) {
            if (!(resCtx.raw as { headersSent?: boolean }).headersSent) resCtx.error(err);
          }
        };
        await runMiddleware(middlewares, reqCtx, resCtx, final);
      };

      if (maxBodySize != null && maxBodySize > 0) {
        const len = contentLength ? parseInt(contentLength, 10) : NaN;
        if (!isNaN(len) && len > maxBodySize) {
          res.cork(() => {
            res.writeStatus("413 Payload Too Large");
            res.writeHeader("Content-Type", "application/json");
            res.end(PAYLOAD_TOO_LARGE_BODY);
          });
          return;
        }
      }

      if (streamBody) {
        runHandler();
        return;
      }

      const noBody = method === "GET" || method === "HEAD" || method === "OPTIONS" || !contentLength || contentLength === "0";
      if (noBody) {
        runHandler();
        return;
      }

      const chunks: Buffer[] = [];
      res.onData((chunk: ArrayBuffer, isLast: boolean) => {
        if (isLast && chunks.length === 0) {
          runHandler(Buffer.from(chunk));
          return;
        }
        chunks.push(Buffer.from(chunk));
        if (isLast) runHandler(Buffer.concat(chunks));
      });
    }
  });

  return uwsApp as UwsApp;
}

function createSseStreamForUws(res: { write: (c: string | Uint8Array) => boolean; end: (c?: string | Uint8Array) => unknown }): import("../types.js").SseStream {
  const CRLF = "\r\n";
  return {
    send(event: import("../types.js").SseEvent) {
      if (event.type) res.write(`event: ${event.type}${CRLF}`);
      if (event.id != null) res.write(`id: ${String(event.id)}${CRLF}`);
      if (event.retry != null) res.write(`retry: ${event.retry}${CRLF}`);
      const data = typeof event.data === "object" ? JSON.stringify(event.data) : String(event.data ?? "");
      if (data) {
        for (const line of data.split("\n")) {
          res.write(`data: ${line}${CRLF}`);
        }
      }
      res.write(CRLF);
    },
    comment(data: string) {
      res.write(`: ${data}${CRLF}`);
    },
    close() {
      res.end();
    },
  };
}
