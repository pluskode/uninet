/**
 * createServer: uWS-backed HTTP, WebSocket, SSE. Single engine.
 */

import type {
  App,
  CreateServerOptions,
  HttpHandler,
  Middleware,
  WsHandlers,
  SseStreamFactory,
} from "../types.js";
import { Router } from "./router.js";
import { cors } from "./cors.js";
import { bodyParser } from "./body-parser.js";
import { cookieParser } from "./cookie-parser.js";
import { accessLog } from "./access-log.js";
import { securityHeaders } from "./security-headers.js";
import { createUpload } from "../upload/create-upload.js";
import { createWsFileReceiver } from "../upload/ws-file-handler.js";
import { createWsNamespace } from "../ws/ws-server.js";
import { runRpcRequest } from "../ws/ws-rpc.js";
import { createUwsServer } from "../engine/uws-server.js";
import type { WsNamespace } from "../types.js";
import {
  DEFAULT_IO_PATH,
  setDefaultNamespace,
  fireConnection,
  dispatchMessage,
  fireDisconnect,
} from "../io/io.js";
import * as http from "node:http";
import { createRequestContext, createResponseContext } from "./context.js";
import { createSseStream } from "../sse/sse.js";
import { runMiddleware } from "./middleware.js";

const NOT_FOUND_BODY = Buffer.from('{"message":"Not Found","statusCode":404}', "utf8");
const PAYLOAD_TOO_LARGE_BODY = Buffer.from('{"message":"Payload Too Large","statusCode":413}', "utf8");

function readBody(raw: http.IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    raw.on("data", (chunk: Buffer) => chunks.push(chunk));
    raw.on("end", () => resolve(Buffer.concat(chunks)));
    raw.on("error", reject);
  });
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
      else if (Array.isArray(out[k])) (out[k] as string[]).push(v);
      else out[k] = [out[k] as string, v];
    }
    return out;
  }
  return buffer.length ? buffer.toString("utf8") : undefined;
}


export function createServer(options: CreateServerOptions = {}): App {
  const port = options.port ?? 3000;
  const host = options.host ?? "0.0.0.0";
  const timeout = options.timeout ?? 30_000;
  const maxBodySize = options.maxBodySize;
  const debug = options.debug === true;
  const wsEnabled = options.ws ?? false;
  const pingInterval = options.pingInterval ?? 25_000;

  const middlewares: Middleware[] = [];
  if (debug) {
    middlewares.push((req, res, next) => {
      const start = Date.now();
      res.raw.on("finish", () => {
        const duration = Date.now() - start;
        const status = (res.raw as { statusCode?: number }).statusCode ?? 0;
        const slow = duration > 1000 ? " [SLOW]" : "";
        console.log(`[uninet] ${req.method} ${req.path} ${status} ${duration}ms${slow}`);
      });
      return next();
    });
  }
  if (options.cors) middlewares.push(cors((options.cors === true ? {} : options.cors) as import("./cors.js").CorsOptions));
  if (options.bodyParser !== false) middlewares.push(bodyParser());
  if (options.cookieParser !== false) middlewares.push(cookieParser(typeof options.cookieParser === "string" ? options.cookieParser : undefined));
  if (options.accessLog) middlewares.push(accessLog((options.accessLog === true ? {} : options.accessLog) as import("./access-log.js").AccessLogOptions));
  if (options.securityHeaders) middlewares.push(securityHeaders((options.securityHeaders === true ? {} : options.securityHeaders) as import("./security-headers.js").SecurityHeadersOptions));

  const router = new Router();
  const wsNamespaces = new Map<string, WsNamespace>();
  let uwsApp: ReturnType<typeof createUwsServer> | null = null;
  const useUws = options.engine !== "node";
  let httpServer: http.Server | null = null;

  if (wsEnabled) {
    const recoverySize = options.recoveryBufferSize ?? 100;
    const defaultNs = createWsNamespace(DEFAULT_IO_PATH, recoverySize);
    wsNamespaces.set(DEFAULT_IO_PATH, defaultNs);
    setDefaultNamespace(defaultNs as import("../ws/ws-namespace.js").WsNamespaceInternal);
    const nsInternal = defaultNs as import("../ws/ws-namespace.js").WsNamespaceInternal;
    router.addWs(DEFAULT_IO_PATH, {
      open(ws) {
        fireConnection(ws);
      },
      message(ws, data) {
        try {
          const str = typeof data === "string" ? data : data.toString();
          const p = JSON.parse(str) as { type?: string; data?: unknown };
          if (p.type && p.type !== "_ack" && p.type !== "_recover" && p.type !== "__rpc" && p.type !== "__rpc_response") {
            dispatchMessage(ws, p.type, p.data);
          }
        } catch {
          /* ignore */
        }
      },
      close(ws) {
        fireDisconnect(ws);
      },
      error() {},
    }, defaultNs);
    router.addHttp("GET", `${DEFAULT_IO_PATH}/poll`, (req, res) => {
      const lastEventId = (req.query.lastEventId as string) ?? "";
      const events = nsInternal._getEventsAfter(lastEventId);
      res.json(events);
    });
    router.addHttp("POST", `${DEFAULT_IO_PATH}/emit`, (req, res) => {
      const body = req.body as { type?: string; data?: unknown; ackId?: string };
      if (body?.type) nsInternal._broadcastPayload({ type: body.type, data: body.data, ackId: body.ackId });
      res.status(204).end();
    });
  }

  const app: App = {
    getRouter() {
      return router;
    },
    use(mw: Middleware) {
      middlewares.push(mw);
      return app;
    },
    get(path: string, handler: HttpHandler, options?: import("../types.js").HttpRouteOptions) {
      router.addHttp("GET", path, handler, options);
      return app;
    },
    post(path: string, handler: HttpHandler, options?: import("../types.js").HttpRouteOptions) {
      router.addHttp("POST", path, handler, options);
      return app;
    },
    put(path: string, handler: HttpHandler, options?: import("../types.js").HttpRouteOptions) {
      router.addHttp("PUT", path, handler, options);
      return app;
    },
    delete(path: string, handler: HttpHandler, options?: import("../types.js").HttpRouteOptions) {
      router.addHttp("DELETE", path, handler, options);
      return app;
    },
    patch(path: string, handler: HttpHandler, options?: import("../types.js").HttpRouteOptions) {
      router.addHttp("PATCH", path, handler, options);
      return app;
    },
    upload(
      path: string,
      opts: import("../upload/create-upload.js").CreateUploadOptions & {
        handler: HttpHandler;
        wsPath?: string;
      }
    ) {
      const { handler, wsPath, ...uploadOpts } = opts;
      app.use(createUpload(uploadOpts));
      app.post(path, handler);
      if (uploadOpts.serveStatic) {
        router.addHttp("GET", "/uploads/:dir/:file", (_req, res) => {
          if (!res.raw.headersSent) res.status(404).json({ message: "Not Found", statusCode: 404 });
        });
      }
      if (wsPath && wsEnabled) {
        const fileReceiver = createWsFileReceiver(uploadOpts);
        const recoverySize = options.recoveryBufferSize ?? 100;
        const namespace = createWsNamespace(wsPath, recoverySize);
        wsNamespaces.set(wsPath, namespace);
        router.addWs(wsPath, {
          open() {},
          message(ws, data) {
            try {
              const p = JSON.parse(data.toString()) as {
                type?: string;
                filename?: string;
                mimetype?: string;
                data?: string;
              };
              fileReceiver(ws, p);
            } catch {
              /* ignore */
            }
          },
          close() {},
          error() {},
        }, namespace as WsNamespace);
      }
      return app;
    },
    prefix(prefixPath: string, fn: (r: {
      get: (path: string, handler: HttpHandler, options?: import("../types.js").HttpRouteOptions) => void;
      post: (path: string, handler: HttpHandler, options?: import("../types.js").HttpRouteOptions) => void;
      put: (path: string, handler: HttpHandler, options?: import("../types.js").HttpRouteOptions) => void;
      delete: (path: string, handler: HttpHandler, options?: import("../types.js").HttpRouteOptions) => void;
      patch: (path: string, handler: HttpHandler, options?: import("../types.js").HttpRouteOptions) => void;
    }) => void) {
      const p = prefixPath.endsWith("/") ? prefixPath.slice(0, -1) : prefixPath;
      const r = {
        get: (path: string, h: HttpHandler, o?: import("../types.js").HttpRouteOptions) =>
          router.addHttp("GET", p + (path.startsWith("/") ? path : "/" + path), h, o),
        post: (path: string, h: HttpHandler, o?: import("../types.js").HttpRouteOptions) =>
          router.addHttp("POST", p + (path.startsWith("/") ? path : "/" + path), h, o),
        put: (path: string, h: HttpHandler, o?: import("../types.js").HttpRouteOptions) =>
          router.addHttp("PUT", p + (path.startsWith("/") ? path : "/" + path), h, o),
        delete: (path: string, h: HttpHandler, o?: import("../types.js").HttpRouteOptions) =>
          router.addHttp("DELETE", p + (path.startsWith("/") ? path : "/" + path), h, o),
        patch: (path: string, h: HttpHandler, o?: import("../types.js").HttpRouteOptions) =>
          router.addHttp("PATCH", p + (path.startsWith("/") ? path : "/" + path), h, o),
      };
      fn(r);
      return app;
    },
    ws(path: string, handlers: WsHandlers, wsOptions?: { adapter?: import("../types.js").WsAdapter }) {
      const recoverySize = options.recoveryBufferSize ?? 100;
      const namespace = createWsNamespace(path, recoverySize, wsOptions?.adapter);
      wsNamespaces.set(path, namespace);
      router.addWs(path, handlers, namespace);
      const ns = namespace as import("../ws/ws-namespace.js").WsNamespaceInternal;
      router.addHttp("GET", `${path}/poll`, (req, res) => {
        const lastEventId = (req.query.lastEventId as string) ?? "";
        const events = ns._getEventsAfter(lastEventId);
        res.json(events);
      });
      router.addHttp("POST", `${path}/emit`, (req, res) => {
        const body = req.body as { type?: string; data?: unknown; ackId?: string };
        if (body?.type) ns._broadcastPayload({ type: body.type, data: body.data, ackId: body.ackId });
        res.status(204).end();
      });
      return app;
    },
    getWsNamespace(path: string) {
      return wsNamespaces.get(path);
    },
    sse(path: string, streamFactory: SseStreamFactory) {
      router.addSse(path, streamFactory);
      return app;
    },
    async listen() {
      if (useUws) {
        uwsApp = createUwsServer({
          port,
          host,
          router,
          middlewares,
          wsNamespaces,
          timeout,
          maxBodySize,
          pingInterval: options.pingInterval ?? pingInterval,
          recoveryBufferSize: options.recoveryBufferSize ?? 100,
          handleRpc: (payload) => runRpcRequest(router, middlewares, payload),
        });
        return new Promise<void>((resolve, reject) => {
          (uwsApp as { listen: (h: string, p: number, cb: (token: unknown) => void) => void }).listen(host, port, (token) => {
            if (token) resolve();
            else reject(new Error("uWS failed to listen"));
          });
        });
      } else {
        httpServer = http.createServer(async (req, res) => {
          const url = req.url ?? "/";
          const qIdx = url.indexOf("?");
          const pathOnly = qIdx === -1 ? url : url.slice(0, qIdx);
          const search = qIdx === -1 ? "" : url.slice(qIdx);
          const method = (req.method ?? "GET").toUpperCase();
          const contentType = req.headers["content-type"] ?? "";
          const contentLength = req.headers["content-length"];

          const match = router.match(method, pathOnly);
          if (!match) {
            res.statusCode = 404;
            res.setHeader("Content-Type", "application/json");
            res.end(NOT_FOUND_BODY);
            return;
          }

          const { route, params } = match;

          if (route.kind === "sse") {
            const reqCtx = createRequestContext(req, pathOnly, params, search, method);
            const resCtx = createResponseContext(res);
            const final = () => {
              if (res.headersSent) return;
              const stream = createSseStream(res);
              Promise.resolve(route.streamFactory(stream, reqCtx)).catch(() => {});
            };
            runMiddleware(middlewares, reqCtx, resCtx, final);
            return;
          }

          if (route.kind === "http") {
            const reqCtx = createRequestContext(req, pathOnly, params, search, method);
            const resCtx = createResponseContext(res);
            const handler = route.handler;
            const streamBody = route.streamBody === true;
            const bodySchema = route.bodySchema;
            const querySchema = route.querySchema;

            const runHandler = async (bodyBuf?: Buffer) => {
              if (res.headersSent) return;
              if (bodyBuf !== undefined && !streamBody) {
                reqCtx.body = contentType.includes("multipart/form-data") ? bodyBuf : parseBody(bodyBuf, contentType);
              }
              const final = async () => {
                if (res.headersSent) return;
                try {
                  if (querySchema) {
                    try {
                      reqCtx.query = querySchema.parse(reqCtx.query) as typeof reqCtx.query;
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
                  if (!res.headersSent) resCtx.end();
                } catch (err) {
                  if (!res.headersSent) resCtx.error(err);
                }
              };
              await runMiddleware(middlewares, reqCtx, resCtx, final);
            };

            if (maxBodySize != null && maxBodySize > 0) {
              const len = contentLength ? parseInt(contentLength, 10) : NaN;
              if (!isNaN(len) && len > maxBodySize) {
                res.statusCode = 413;
                res.setHeader("Content-Type", "application/json");
                res.end(PAYLOAD_TOO_LARGE_BODY);
                return;
              }
            }

            if (streamBody) {
              runHandler();
              return;
            }

            const noBody =
              method === "GET" || method === "HEAD" || method === "OPTIONS" || !contentLength || contentLength === "0";
            if (noBody) {
              runHandler();
              return;
            }

            try {
              const bodyBuf = await readBody(req);
              runHandler(bodyBuf);
            } catch (err) {
              if (!res.headersSent) resCtx.error(err);
            }
          }
        });

        if (wsEnabled) {
          const { createWsServer } = await import("../ws/ws-server.js");
          await createWsServer(httpServer, (p) => {
            const match = router.match("WS", p);
            if (!match || match.route.kind !== "ws") return null;
            return {
              handlers: match.route.handlers,
              params: match.params,
              namespace: match.route.namespace,
            };
          }, {
            pingInterval: options.pingInterval ?? pingInterval,
            perMessageDeflate: options.wsCompression ?? false,
            handleRpc: (payload) => runRpcRequest(router, middlewares, payload),
          });
        }

        return new Promise<void>((resolve, reject) => {
          httpServer!.listen(port, host, () => resolve());
          httpServer!.on("error", reject);
        });
      }
    },
    async close() {
      if (uwsApp) {
        (uwsApp as { close: () => void }).close();
        uwsApp = null;
      }
      if (httpServer) {
        await new Promise<void>((resolve, reject) => {
          httpServer!.close((err) => {
            if (err) reject(err);
            else resolve();
          });
        });
        httpServer = null;
      }
      return Promise.resolve();
    },
  };

  return app;
}
