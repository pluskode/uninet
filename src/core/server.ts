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
    },
    async close() {
      if (uwsApp) {
        (uwsApp as { close: () => void }).close();
        uwsApp = null;
      }
      return Promise.resolve();
    },
  };

  return app;
}
