/**
 * Single createServer() entry: wraps Node http.createServer or optional uWS engine.
 * Upgrade handling for WS; stream handling for SSE; one request lifecycle.
 */

import * as http from "node:http";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
import type {
  App,
  CreateServerOptions,
  HttpHandler,
  Middleware,
  WsHandlers,
  SseStreamFactory,
} from "../types.js";
import { Router } from "./router.js";
import { runMiddleware } from "./middleware.js";
import { createRequestContext, createResponseContext } from "./context.js";
import { createSseStream } from "../sse/sse.js";
import { createWsServer, createWsNamespace } from "../ws/ws-server.js";
import { createError } from "./errors.js";
import { defaultTransport } from "./transport.js";
import { createUpload } from "../upload/create-upload.js";
import { createWsFileReceiver } from "../upload/ws-file-handler.js";
import { createUwsServer } from "../engine/uws-server.js";
import type { WsNamespace } from "../types.js";
import type { IncomingMessage, ServerResponse } from "node:http";

type ServerLike = http.Server | { on(event: string, handler: (...args: unknown[]) => void): void; listen(port: number, host: string, cb?: () => void): void; close(cb?: (err?: Error) => void): void };

/** Static response bodies to avoid JSON.stringify + allocation on hot path */
const NOT_FOUND_BODY = Buffer.from('{"message":"Not Found","statusCode":404}', "utf8");
const PAYLOAD_TOO_LARGE_BODY = Buffer.from('{"message":"Payload Too Large","statusCode":413}', "utf8");
const REQUEST_TIMEOUT_BODY = Buffer.from('{"message":"Request Timeout","statusCode":408,"code":"ETIMEDOUT"}', "utf8");

const MAX_SINGLE_READ = 64 * 1024; // 64KB: use single buffer when Content-Length known and <= this

function readBody(raw: IncomingMessage): Promise<Buffer> {
  const cl = raw.headers["content-length"];
  const len = cl ? parseInt(String(cl), 10) : NaN;
  if (!isNaN(len) && len >= 0 && len <= MAX_SINGLE_READ) {
    return new Promise((resolve, reject) => {
      const buf = Buffer.allocUnsafe(len);
      let offset = 0;
      raw.on("data", (chunk: Buffer) => {
        const toCopy = Math.min(chunk.length, len - offset);
        if (toCopy > 0) chunk.copy(buf, offset, 0, toCopy);
        offset += chunk.length;
      });
      raw.on("end", () => resolve(offset >= len ? buf : buf.subarray(0, offset)));
      raw.on("error", reject);
    });
  }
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
    const out: Record<string, string> = {};
    for (const part of str.split("&")) {
      const eq = part.indexOf("=");
      const k = decodeURIComponent(part.slice(0, eq).replace(/\+/g, " "));
      const v = eq === -1 ? "" : decodeURIComponent(part.slice(eq + 1).replace(/\+/g, " "));
      out[k] = v;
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
  const useHttp2 = Boolean(options.http2);
  const wsEnabled = (options.ws ?? false) && !useHttp2;
  const pingInterval = options.pingInterval ?? 25_000;
  /** Default engine is uws when no server/transport; set engine: "node" or pass server/transport for Node HTTP. */
  const useUws =
    options.engine !== "node" &&
    !useHttp2 &&
    options.server == null &&
    options.transport == null;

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
  const router = new Router();
  const wsNamespaces = new Map<string, WsNamespace>();
  let httpServer: ServerLike | null = useUws ? null : (options.server ?? null);
  const createdServer = !options.server && !useUws;
  let uwsApp: ReturnType<typeof createUwsServer> | null = null;

  if (!useUws && !httpServer) {
    if (useHttp2) {
      const http2 = require("node:http2") as typeof import("node:http2");
      httpServer =
        typeof options.http2 === "object" && options.http2.key && options.http2.cert
          ? http2.createSecureServer({ key: options.http2.key, cert: options.http2.cert })
          : http2.createServer();
    } else if (options.transport) {
      httpServer = options.transport.createServer() as ServerLike;
    } else {
      httpServer = defaultTransport.createServer() as ServerLike;
    }
  }

  const handleRequest = (req: IncomingMessage, res: ServerResponse) => {
    const path = (req.url ?? "/").includes("?")
      ? (req.url ?? "/").slice(0, (req.url ?? "/").indexOf("?"))
      : req.url ?? "/";
    const method = (req.method ?? "GET").toUpperCase();

    if (method === "OPTIONS" && middlewares.length > 0) {
      const reqCtx = createRequestContext(req, path, {});
      const resCtx = createResponseContext(res);
      const final = () => {
        if (!res.headersSent) {
          res.statusCode = 204;
          res.end();
        }
      };
      runMiddleware(middlewares, reqCtx, resCtx, final);
      return;
    }

    const match = router.match(method, path);
    if (!match) {
      res.statusCode = 404;
      res.setHeader("Content-Type", "application/json");
      res.end(NOT_FOUND_BODY);
      return;
    }

    const { route, params } = match;

    if (route.kind === "sse") {
      const reqCtx = createRequestContext(req, path, params);
      const resCtx = createResponseContext(res);
      const final = () => {
        const stream = createSseStream(res);
        Promise.resolve(route.streamFactory(stream, reqCtx)).catch((err) => {
          resCtx.error(err);
        });
      };
      runMiddleware(middlewares, reqCtx, resCtx, final);
      return;
    }

    if (route.kind === "http") {
      const reqCtx = createRequestContext(req, path, params);
      const resCtx = createResponseContext(res);
      const handler = route.handler;
      const streamBody = route.streamBody === true;
      const bodySchema = route.bodySchema;
      const querySchema = route.querySchema;

      if (timeout > 0) {
        const t = setTimeout(() => {
          if (!res.headersSent && resCtx.sendPrepared) {
            resCtx.status(408);
            resCtx.sendPrepared(REQUEST_TIMEOUT_BODY);
          } else if (!res.headersSent) {
            resCtx.error(createError(408, "Request Timeout", "ETIMEDOUT"));
          }
        }, timeout);
        res.on("close", () => clearTimeout(t));
      }

      const final = async () => {
        if (res.headersSent) return;
        try {
          if (querySchema) {
            try {
              querySchema.parse(reqCtx.query);
            } catch (e) {
              const err = e as Error & { issues?: unknown[]; errors?: unknown[] };
              const issues = err.issues ?? err.errors;
              if (issues && Array.isArray(issues)) {
                resCtx.status(400).json({ message: "Validation failed", errors: issues });
              } else {
                resCtx.status(400).json({
                  message: err.message ?? "Validation failed",
                  errors: [{ message: String(e) }],
                });
              }
              return;
            }
          }
          if (bodySchema && reqCtx.body !== undefined) {
            try {
              reqCtx.body = bodySchema.parse(reqCtx.body);
            } catch (e) {
              const err = e as Error & { issues?: unknown[]; errors?: unknown[] };
              const issues = err.issues ?? err.errors;
              if (issues && Array.isArray(issues)) {
                resCtx.status(400).json({ message: "Validation failed", errors: issues });
              } else {
                resCtx.status(400).json({
                  message: err.message ?? "Validation failed",
                  errors: [{ message: String(e) }],
                });
              }
              return;
            }
          }
          await handler(reqCtx, resCtx);
          if (!res.headersSent) res.end();
        } catch (err) {
          if (!res.headersSent) resCtx.error(err);
        }
      };

      (async () => {
        try {
          if (maxBodySize != null && maxBodySize > 0) {
            const cl = req.headers["content-length"];
            const len = cl ? parseInt(String(cl), 10) : NaN;
            if (!isNaN(len) && len > maxBodySize) {
              req.resume();
              res.statusCode = 413;
              res.setHeader("Content-Type", "application/json");
              res.end(PAYLOAD_TOO_LARGE_BODY);
              return;
            }
          }
          if (!streamBody) {
            const contentType = (req.headers["content-type"] as string) ?? "";
            const bodyBuf = await readBody(req);
            reqCtx.body =
              contentType.includes("multipart/form-data") ? bodyBuf : parseBody(bodyBuf, contentType);
          }
          await runMiddleware(middlewares, reqCtx, resCtx, final);
        } catch (err) {
          if (!res.headersSent) resCtx.error(err);
        }
      })();
      return;
    }

    res.statusCode = 404;
    res.end();
  };

  const onRequest = (req: unknown, res: unknown) => handleRequest(req as IncomingMessage, res as ServerResponse);
  if (httpServer) {
    if (createdServer) {
      httpServer.on("request", onRequest);
    } else {
      (httpServer as http.Server).on("request", onRequest);
    }
  }

  const app: App = {
    get server() {
      if (useUws) return undefined;
      return (httpServer as App["server"]) ?? undefined;
    },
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
        });
        return new Promise<void>((resolve, reject) => {
          (uwsApp as { listen: (h: string, p: number, cb: (token: unknown) => void) => void }).listen(host, port, (token) => {
            if (token) resolve();
            else reject(new Error("uWS failed to listen"));
          });
        });
      }
      if (wsEnabled && httpServer && "on" in httpServer) {
        await createWsServer(httpServer as http.Server, (p) => router.matchWs(p), {
          pingInterval: options.pingInterval ?? pingInterval,
          perMessageDeflate: options.wsCompression ?? false,
        });
      }
      return new Promise<void>((resolve, reject) => {
        if (!createdServer) {
          resolve();
          return;
        }
        (httpServer as ServerLike).listen(port, host, () => resolve());
        if (httpServer && "on" in httpServer) (httpServer as http.Server).on("error", reject);
      });
    },
    async close() {
      if (uwsApp) {
        (uwsApp as { close: () => void }).close();
        uwsApp = null;
        return;
      }
      return new Promise<void>((resolve, reject) => {
        if (!httpServer) {
          resolve();
          return;
        }
        if (!createdServer) {
          if ("removeAllListeners" in httpServer) (httpServer as http.Server).removeAllListeners("request");
          resolve();
          return;
        }
        (httpServer as ServerLike).close((err?: Error) => (err ? reject(err) : resolve()));
        httpServer = null;
      });
    },
  };

  return app;
}
