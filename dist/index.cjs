"use strict";
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// src/index.ts
var index_exports = {};
__export(index_exports, {
  HttpError: () => HttpError,
  Router: () => Router,
  accessLog: () => accessLog,
  bodyParser: () => bodyParser,
  bodyValidator: () => bodyValidator,
  compress: () => compress,
  cookieParser: () => cookieParser,
  cors: () => cors,
  createError: () => createError,
  createRequestContext: () => createRequestContext,
  createResponseContext: () => createResponseContext,
  createServer: () => createServer2,
  createSseStream: () => createSseStream,
  createStatic: () => createStatic,
  createTestClient: () => createTestClient,
  createUpload: () => createUpload,
  createWsFileReceiver: () => createWsFileReceiver,
  createWsNamespace: () => createWsNamespace,
  createWsServer: () => createWsServer,
  defaultTransport: () => defaultTransport,
  formatError: () => formatError,
  getStickyKey: () => getStickyKey,
  gracefulShutdown: () => gracefulShutdown,
  health: () => health,
  isHttpError: () => isHttpError,
  queryValidator: () => queryValidator,
  rateLimit: () => rateLimit,
  requestId: () => requestId,
  runMiddleware: () => runMiddleware,
  securityHeaders: () => securityHeaders,
  streamToFile: () => streamToFile,
  structuredLog: () => structuredLog
});
module.exports = __toCommonJS(index_exports);

// src/core/server.ts
var import_node_module2 = require("module");

// src/core/router.ts
var SLASH = "/";
function splitPath(path7) {
  if (!path7 || path7 === SLASH) return [];
  const s = path7.startsWith(SLASH) ? path7.slice(1) : path7;
  return s.split(SLASH).filter(Boolean);
}
var Router = class {
  roots = /* @__PURE__ */ new Map();
  ensureMethod(method) {
    let root = this.roots.get(method);
    if (!root) {
      root = { static: /* @__PURE__ */ new Map() };
      this.roots.set(method, root);
    }
    return root;
  }
  addToNode(node, segments, route) {
    if (segments.length === 0) {
      node.route = route;
      return;
    }
    const seg = segments[0];
    const rest = segments.slice(1);
    if (seg.startsWith(":")) {
      const name = seg.slice(1);
      if (!node.param) {
        node.param = { name, node: { static: /* @__PURE__ */ new Map() } };
      }
      this.addToNode(node.param.node, rest, route);
      return;
    }
    let next = node.static?.get(seg);
    if (!next) {
      next = { static: /* @__PURE__ */ new Map() };
      if (!node.static) node.static = /* @__PURE__ */ new Map();
      node.static.set(seg, next);
    }
    this.addToNode(next, rest, route);
  }
  addHttp(method, path7, handler, options) {
    const segments = splitPath(path7);
    const root = this.ensureMethod(method);
    this.addToNode(root, segments, {
      kind: "http",
      method,
      handler,
      streamBody: options?.streamBody,
      bodySchema: options?.body,
      querySchema: options?.query
    });
  }
  addWs(path7, handlers, namespace) {
    const segments = splitPath(path7);
    const root = this.ensureMethod("WS");
    this.addToNode(root, segments, { kind: "ws", handlers, namespace });
  }
  addSse(path7, streamFactory) {
    const segments = splitPath(path7);
    const root = this.ensureMethod("GET");
    this.addToNode(root, segments, { kind: "sse", streamFactory });
  }
  match(method, path7) {
    const segments = splitPath(path7);
    const root = this.roots.get(method) ?? this.roots.get("*");
    if (!root) return null;
    const params = {};
    const found = this.walk(root, segments, 0, params);
    return found ? { route: found, params } : null;
  }
  /** Match WebSocket upgrade by path only. */
  matchWs(path7) {
    const result = this.match("WS", path7);
    if (!result || result.route.kind !== "ws") return null;
    return { handlers: result.route.handlers, params: result.params, namespace: result.route.namespace };
  }
  walk(node, segments, i, params) {
    if (i === segments.length) {
      return node.route ?? null;
    }
    const seg = segments[i];
    const nextStatic = node.static?.get(seg);
    if (nextStatic) {
      const r = this.walk(nextStatic, segments, i + 1, params);
      if (r) return r;
    }
    if (node.param) {
      params[node.param.name] = seg;
      const r = this.walk(node.param.node, segments, i + 1, params);
      if (r) return r;
      delete params[node.param.name];
    }
    return null;
  }
  /** List all registered HTTP routes (method + path). */
  listHttpRoutes() {
    const out = [];
    for (const [method, root] of this.roots) {
      if (method === "WS") continue;
      this.collectPaths(root, [], method, out);
    }
    return out;
  }
  collectPaths(node, prefix, method, out) {
    if (node.route?.kind === "http") {
      const path7 = prefix.length === 0 ? "/" : "/" + prefix.join("/");
      out.push({ method, path: path7 });
    }
    if (node.static) {
      for (const [seg, child] of node.static) {
        this.collectPaths(child, [...prefix, seg], method, out);
      }
    }
    if (node.param) {
      this.collectPaths(node.param.node, [...prefix, ":" + node.param.name], method, out);
    }
  }
};

// src/core/middleware.ts
function runMiddleware(middlewares, req, res, final) {
  let i = 0;
  const next = () => {
    if (i >= middlewares.length) {
      return Promise.resolve().then(final);
    }
    const mw = middlewares[i++];
    const result = mw(req, res, next);
    if (result instanceof Promise) {
      return result;
    }
    return Promise.resolve();
  };
  return next();
}

// src/core/context.ts
var fs = __toESM(require("fs"), 1);
var path = __toESM(require("path"), 1);

// src/core/errors.ts
var isProd = process.env.NODE_ENV === "production";
var HttpError = class _HttpError extends Error {
  constructor(statusCode, message, code) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.name = "HttpError";
    Object.setPrototypeOf(this, _HttpError.prototype);
  }
};
function isHttpError(err) {
  return err instanceof HttpError;
}
function createError(statusCode, message, code) {
  return new HttpError(statusCode, message, code);
}
function formatError(err) {
  const statusCode = isHttpError(err) ? err.statusCode : 500;
  const message = isHttpError(err) ? err.message : err instanceof Error ? err.message : "Internal Server Error";
  const code = isHttpError(err) ? err.code : void 0;
  const stack = !isProd && err instanceof Error ? err.stack : void 0;
  return { message, statusCode, code, stack };
}

// src/core/context.ts
var QUERY_SEP = "?";
var AMP = "&";
var EQ = "=";
function parseQuery(search) {
  if (!search || search.charAt(0) !== "?") return {};
  const out = {};
  const q = search.slice(1);
  for (const part of q.split(AMP)) {
    const i = part.indexOf(EQ);
    if (i === -1) {
      const k = decodeURIComponent(part.replace(/\+/g, " "));
      out[k] = out[k] === void 0 ? "" : Array.isArray(out[k]) ? out[k] : [out[k], ""];
    } else {
      const k = decodeURIComponent(part.slice(0, i).replace(/\+/g, " "));
      const v = decodeURIComponent(part.slice(i + 1).replace(/\+/g, " "));
      if (out[k] === void 0) out[k] = v;
      else if (Array.isArray(out[k])) out[k].push(v);
      else out[k] = [out[k], v];
    }
  }
  return out;
}
function headersToRecord(raw) {
  const out = {};
  if (!raw) return out;
  for (const [k, v] of Object.entries(raw)) {
    if (v === void 0) continue;
    out[k.toLowerCase()] = Array.isArray(v) ? v.join(", ") : String(v);
  }
  return out;
}
function createRequestContext(raw, pathOnly, params = {}) {
  const url = raw.url ?? "/";
  const search = url.includes(QUERY_SEP) ? url.slice(url.indexOf(QUERY_SEP)) : "";
  let _headers = null;
  let _query = null;
  return {
    get method() {
      return (raw.method ?? "GET").toUpperCase();
    },
    url,
    path: pathOnly,
    get headers() {
      if (_headers === null) _headers = headersToRecord(raw.headers);
      return _headers;
    },
    get query() {
      if (_query === null) _query = parseQuery(search);
      return _query;
    },
    params,
    body: void 0,
    bodyStream: raw,
    raw
  };
}
function createResponseContext(raw) {
  let statusCode = 200;
  const res = {
    raw,
    status(code) {
      statusCode = code;
      raw.statusCode = code;
      return res;
    },
    setHeader(name, value) {
      raw.setHeader(name, Array.isArray(value) ? value : String(value));
      return res;
    },
    json(data) {
      if (!raw.headersSent) {
        raw.statusCode = statusCode;
        raw.setHeader("Content-Type", "application/json; charset=utf-8");
      }
      raw.end(JSON.stringify(data));
    },
    sendPrepared(body, contentType = "application/json; charset=utf-8") {
      if (!raw.headersSent) {
        raw.statusCode = statusCode;
        raw.setHeader("Content-Type", contentType);
      }
      raw.end(body);
    },
    text(data) {
      if (!raw.headersSent) {
        raw.statusCode = statusCode;
        raw.setHeader("Content-Type", "text/plain; charset=utf-8");
      }
      raw.end(data);
    },
    redirect(url, code = 302) {
      raw.statusCode = code;
      raw.setHeader("Location", url);
      raw.end();
      return res;
    },
    error(err) {
      const payload = formatError(err);
      if (!raw.headersSent) {
        raw.statusCode = payload.statusCode;
        raw.setHeader("Content-Type", "application/json; charset=utf-8");
      }
      raw.end(JSON.stringify(payload));
    },
    end() {
      raw.end();
    },
    async stream(iterable) {
      if (raw.headersSent) return;
      raw.statusCode = statusCode;
      raw.setHeader("Transfer-Encoding", "chunked");
      for await (const chunk of iterable) {
        const buf = typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk;
        raw.write(buf);
      }
      raw.end();
    },
    etag(hash) {
      raw.setHeader("ETag", hash.startsWith('"') ? hash : `"${hash}"`);
      return res;
    },
    async download(filePath, filename) {
      if (raw.headersSent) return;
      try {
        const name = filename ?? path.basename(filePath);
        const safe = name.replace(/[^\w.-]/g, "_");
        raw.statusCode = 200;
        raw.setHeader("Content-Disposition", `attachment; filename="${safe}"`);
        const stream = fs.createReadStream(filePath);
        await new Promise((resolve3, reject) => {
          stream.on("error", reject);
          raw.on("finish", () => resolve3());
          stream.pipe(raw);
        });
      } catch (err) {
        if (!raw.headersSent) {
          raw.statusCode = 404;
          raw.setHeader("Content-Type", "application/json");
          raw.end(Buffer.from('{"message":"Not Found","statusCode":404}', "utf8"));
        }
      }
    }
  };
  return res;
}

// src/sse/sse.ts
var CRLF = "\r\n";
function createSseStream(raw) {
  raw.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no"
  });
  return {
    send(event) {
      if (event.type) raw.write(`event: ${event.type}${CRLF}`);
      if (event.id != null) raw.write(`id: ${String(event.id)}${CRLF}`);
      if (event.retry != null) raw.write(`retry: ${event.retry}${CRLF}`);
      const data = typeof event.data === "object" ? JSON.stringify(event.data) : String(event.data ?? "");
      if (data) {
        for (const line of data.split("\n")) {
          raw.write(`data: ${line}${CRLF}`);
        }
      }
      raw.write(CRLF);
    },
    comment(data) {
      raw.write(`: ${data}${CRLF}`);
    },
    close() {
      raw.end();
    }
  };
}

// src/ws/ws-namespace.ts
var eventIdCounter = 0;
function nextEventId() {
  return `e${Date.now()}-${++eventIdCounter}`;
}
var ackIdCounter = 0;
function nextAckId() {
  return `a${++ackIdCounter}`;
}
function buildPacket(event, data, options) {
  const p = { type: event, data };
  if (!options?.volatile) p.id = nextEventId();
  if (options?.ack) p.ackId = nextAckId();
  return p;
}
function createWsNamespace(path7, recoveryBufferSize = 100, adapter) {
  const sockets = /* @__PURE__ */ new Map();
  const rooms = /* @__PURE__ */ new Map();
  const socketRooms = /* @__PURE__ */ new Map();
  const pendingAcks = /* @__PURE__ */ new Map();
  const eventBuffer = [];
  const maxBuffer = Math.max(0, recoveryBufferSize);
  function addToBuffer(p) {
    if (!p.id || maxBuffer === 0) return;
    eventBuffer.push(p);
    if (eventBuffer.length > maxBuffer) eventBuffer.shift();
  }
  function sendPacket(socket, p, ack) {
    if (p.ackId && ack) pendingAcks.set(p.ackId, ack);
    try {
      socket.send(JSON.stringify(p));
    } catch {
      if (p.ackId) pendingAcks.delete(p.ackId);
    }
  }
  function deliverPayload(packet, toSocketIdOrRoom) {
    const payload = JSON.stringify(packet);
    if (toSocketIdOrRoom) {
      const socket = sockets.get(toSocketIdOrRoom);
      if (socket) {
        sendPacket(socket, packet);
        return;
      }
      const roomSocketIds = rooms.get(toSocketIdOrRoom);
      if (roomSocketIds) {
        for (const id of roomSocketIds) {
          const s = sockets.get(id);
          if (s) s.send(payload);
        }
        return;
      }
      return;
    }
    for (const s of sockets.values()) {
      try {
        s.send(payload);
      } catch {
      }
    }
  }
  const ns = {
    path: path7,
    broadcast(event, data, options) {
      const p = buildPacket(event, data, options);
      addToBuffer(p);
      deliverPayload(p);
      if (adapter) adapter.publish(path7, { t: "b", event, data, options, packet: p });
    },
    to(socketIdOrRoomId) {
      return {
        emit(event, data, options) {
          const p = buildPacket(event, data, options);
          addToBuffer(p);
          const socket = sockets.get(socketIdOrRoomId);
          if (socket) {
            sendPacket(socket, p, options?.ack);
          } else {
            const roomSocketIds = rooms.get(socketIdOrRoomId);
            if (roomSocketIds) {
              for (const id of roomSocketIds) {
                const s = sockets.get(id);
                if (s) sendPacket(s, p, options?.ack);
              }
            }
          }
          if (adapter) adapter.publish(path7, { t: "to", event, data, options, to: socketIdOrRoomId, packet: p });
        }
      };
    },
    socketIds() {
      return Array.from(sockets.keys());
    },
    count() {
      return sockets.size;
    },
    _add(socket) {
      sockets.set(socket.id, socket);
    },
    _remove(socket) {
      sockets.delete(socket.id);
      const roomSet = socketRooms.get(socket.id);
      if (roomSet) {
        for (const roomId of roomSet) {
          const set = rooms.get(roomId);
          if (set) {
            set.delete(socket.id);
            if (set.size === 0) rooms.delete(roomId);
          }
        }
        socketRooms.delete(socket.id);
      }
    },
    _join(socketId, roomId) {
      if (!rooms.has(roomId)) rooms.set(roomId, /* @__PURE__ */ new Set());
      rooms.get(roomId).add(socketId);
      if (!socketRooms.has(socketId)) socketRooms.set(socketId, /* @__PURE__ */ new Set());
      socketRooms.get(socketId).add(roomId);
    },
    _leave(socketId, roomId) {
      const set = rooms.get(roomId);
      if (set) {
        set.delete(socketId);
        if (set.size === 0) rooms.delete(roomId);
      }
      socketRooms.get(socketId)?.delete(roomId);
    },
    _getRooms(socketId) {
      return Array.from(socketRooms.get(socketId) ?? []);
    },
    _deliverAck(ackId, data, err) {
      const cb = pendingAcks.get(ackId);
      if (cb) {
        pendingAcks.delete(ackId);
        cb(err ?? null, data);
      }
    },
    _getEventsAfter(lastEventId) {
      const idx = eventBuffer.findIndex((e) => e.id === lastEventId);
      if (idx === -1) return eventBuffer.slice();
      return eventBuffer.slice(idx + 1);
    },
    _broadcastPayload(packet) {
      deliverPayload(packet);
    },
    _getSocket(id) {
      return sockets.get(id);
    },
    _deliverFromRemote(message) {
      const { packet, to: toId } = message;
      if (message.t === "to" && toId) deliverPayload(packet, toId);
      else deliverPayload(packet);
    }
  };
  if (adapter) {
    const unsub = adapter.subscribe(path7, (msg) => ns._deliverFromRemote(msg));
    if (typeof unsub === "function") {
      const origRemove = ns._remove.bind(ns);
      ns._remove = (socket) => {
        origRemove(socket);
      };
    }
  }
  return ns;
}

// src/ws/ws-server.ts
var wsModule = null;
async function loadWs() {
  if (wsModule) return wsModule;
  try {
    wsModule = await import("ws");
    return wsModule;
  } catch {
    throw new Error("uninet: WebSocket server requires optional dependency 'ws'. Install with: npm install ws");
  }
}
function createSocketId() {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;
}
var PING = "ping";
var PONG = "pong";
function serializeEvent(event, data) {
  return JSON.stringify({ type: event, data });
}
async function createWsServer(server, pathMatch, options) {
  const pingInterval = options?.pingInterval ?? 0;
  const perMessageDeflate = options?.perMessageDeflate ?? false;
  const ws = await loadWs();
  const { WebSocketServer } = ws;
  const wss = new WebSocketServer({ noServer: true, perMessageDeflate });
  server.on("upgrade", async (request, socket, head) => {
    const url = request.url ?? "/";
    const pathOnly = url.includes("?") ? url.slice(0, url.indexOf("?")) : url;
    const match = pathMatch(pathOnly);
    if (!match) {
      socket.destroy();
      return;
    }
    const { handlers, params, namespace } = match;
    if (handlers.auth) {
      try {
        const ok = await Promise.resolve(handlers.auth(request));
        if (!ok) {
          socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
          socket.destroy();
          return;
        }
      } catch {
        socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
        socket.destroy();
        return;
      }
    }
    const ns = namespace;
    wss.handleUpgrade(request, socket, head, (rawWs) => {
      const id = createSocketId();
      const base = {
        send(data) {
          rawWs.send(data);
        },
        close(code, reason) {
          rawWs.close(code, reason);
        },
        on(event, fn) {
          rawWs.on(event, fn);
        },
        get readyState() {
          return rawWs.readyState;
        }
      };
      const extended = {
        ...base,
        id,
        emit(event, data) {
          rawWs.send(serializeEvent(event, data));
        },
        join(roomId) {
          ns._join(id, roomId);
        },
        leave(roomId) {
          ns._leave(id, roomId);
        },
        rooms() {
          return ns._getRooms(id);
        }
      };
      ns._add(extended);
      let pingTimer = null;
      let pongReceived = true;
      if (pingInterval > 0) {
        pingTimer = setInterval(() => {
          if (!pongReceived) {
            rawWs.close();
            return;
          }
          pongReceived = false;
          try {
            rawWs.send(PING);
          } catch {
            rawWs.close();
          }
        }, pingInterval);
      }
      rawWs.on("message", (data) => {
        const raw = Buffer.isBuffer(data) ? data : typeof data === "string" ? data : Buffer.from(data);
        const str = raw.toString();
        if (str === PONG) {
          pongReceived = true;
          return;
        }
        try {
          const p = JSON.parse(str);
          if (p.type === "_ack") {
            ns._deliverAck(p.ackId, p.data);
            return;
          }
          if (p.type === "_recover" && p.lastEventId != null) {
            const events = ns._getEventsAfter(p.lastEventId);
            for (const e of events) {
              try {
                rawWs.send(JSON.stringify(e));
              } catch {
                break;
              }
            }
            return;
          }
        } catch {
        }
        const h = handlers.message;
        if (h) {
          Promise.resolve(h(extended, raw, namespace)).catch((err) => {
            const eh = handlers.error;
            if (eh) eh(extended, err instanceof Error ? err : new Error(String(err)));
          });
        }
      });
      rawWs.on("close", () => {
        if (pingTimer) clearInterval(pingTimer);
        ns._remove(extended);
        handlers.close?.(extended);
      });
      rawWs.on("error", (err) => {
        handlers.error?.(extended, err instanceof Error ? err : new Error(String(err)));
      });
      const reqCtx = createRequestContext(request, pathOnly, params);
      handlers.open?.(extended, reqCtx, namespace);
    });
  });
}

// src/core/transport.ts
var http = __toESM(require("http"), 1);
var defaultTransport = {
  createServer() {
    return http.createServer();
  }
};

// src/upload/create-upload.ts
var fs2 = __toESM(require("fs"), 1);
var path2 = __toESM(require("path"), 1);

// src/upload/multipart.ts
var CRLF2 = Buffer.from("\r\n");
var DASH = 45;
var LF = 10;
function getBoundary(contentType) {
  const i = contentType.indexOf("boundary=");
  if (i === -1) return null;
  const start = i + 9;
  let end = start;
  const q = contentType.charCodeAt(start) === 34;
  if (q) {
    end = contentType.indexOf('"', start + 1);
    return end === -1 ? null : contentType.slice(start + 1, end).trim();
  }
  while (end < contentType.length) {
    const c = contentType.charCodeAt(end);
    if (c === 32 || c === 59 || c === LF) break;
    end++;
  }
  return contentType.slice(start, end).trim();
}
function parseDisposition(header) {
  const out = {};
  const nameMatch = header.match(/name="([^"]*)"/);
  if (nameMatch) out.name = nameMatch[1];
  const filenameMatch = header.match(/filename="([^"]*)"/);
  if (filenameMatch) out.filename = filenameMatch[1];
  return out;
}
function parseContentType(line) {
  const i = line.indexOf(":");
  if (i === -1) return "application/octet-stream";
  return line.slice(i + 1).trim().split(";")[0].trim() || "application/octet-stream";
}
function parseMultipart(buffer, contentType) {
  const boundary = getBoundary(contentType);
  if (!boundary) return [];
  const boundaryBuf = Buffer.from("\r\n--" + boundary);
  const startBoundary = Buffer.from("--" + boundary);
  const parts = [];
  let pos = 0;
  if (buffer.subarray(0, startBoundary.length).equals(startBoundary)) {
    pos = startBoundary.length;
    if (buffer[pos] === 13 && buffer[pos + 1] === 10) pos += 2;
  } else {
    const idx = buffer.indexOf(boundaryBuf);
    if (idx === -1) return parts;
    pos = idx + boundaryBuf.length;
  }
  while (pos < buffer.length) {
    const headerEnd = buffer.indexOf(Buffer.from("\r\n\r\n"), pos);
    if (headerEnd === -1) break;
    const headerBlock = buffer.subarray(pos, headerEnd).toString("utf8").toLowerCase();
    let bodyEnd = buffer.indexOf(boundaryBuf, headerEnd + 4);
    if (bodyEnd === -1) bodyEnd = buffer.length;
    let body = buffer.subarray(headerEnd + 4, bodyEnd);
    if (body.length >= 2 && body.subarray(body.length - 2).equals(CRLF2))
      body = body.subarray(0, body.length - 2);
    const nextPos = bodyEnd + boundaryBuf.length;
    if (nextPos < buffer.length && buffer[nextPos] === DASH && buffer[nextPos + 1] === DASH) break;
    pos = nextPos;
    const lines = headerBlock.split(/\r?\n/);
    let name = "";
    let filename;
    let mimetype = "application/octet-stream";
    for (const line of lines) {
      if (line.startsWith("content-disposition:")) {
        const d = parseDisposition(line);
        name = d.name ?? "";
        filename = d.filename;
      } else if (line.startsWith("content-type:")) {
        mimetype = parseContentType(line);
      }
    }
    if (!name) continue;
    parts.push({ name, filename, mimetype, data: body });
  }
  return parts;
}

// src/upload/create-upload.ts
var MIME_PATTERNS = {
  image: /^image\//,
  pdf: /pdf$/,
  doc: /(msword|vnd\.openxmlformats|officedocument)/,
  video: /^video\//
};
var DEFAULT_OPTIONS = {
  prefix: "file",
  directory: "files",
  serveStatic: false,
  sizeLimit: 5 * 1024 * 1024,
  fieldName: "file",
  multiple: false,
  maxCount: 3,
  allowedTypes: [],
  fields: null,
  baseDir: process.cwd()
};
function ensureDir(dir) {
  if (!fs2.existsSync(dir)) {
    fs2.mkdirSync(dir, { recursive: true });
  }
}
function fileFilter(mimetype, allowedTypes) {
  if (allowedTypes.length === 0) return true;
  const m = mimetype.toLowerCase();
  for (const t of allowedTypes) {
    const re = MIME_PATTERNS[t];
    if (re?.test(m)) return true;
  }
  return false;
}
function createUpload(options = {}) {
  const opts = { ...DEFAULT_OPTIONS, ...options };
  const uploadDir = path2.isAbsolute(opts.directory) ? opts.directory : path2.join(opts.baseDir, "uploads", opts.directory);
  ensureDir(uploadDir);
  const urlPrefix = `/uploads/${opts.directory}`;
  const uploadsBase = path2.join(opts.baseDir, "uploads");
  const MIME2 = {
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
    ".pdf": "application/pdf"
  };
  return async (req, res, next) => {
    if (opts.serveStatic && req.method === "GET" && req.path?.startsWith("/uploads/")) {
      const suffix = req.path.slice("/uploads/".length);
      const [dir, ...fileParts] = suffix.split("/");
      const file = fileParts.join("/");
      if (dir && file && !dir.includes("..") && !file.includes("..")) {
        const filePath = path2.join(uploadsBase, dir, file);
        const realPath = path2.resolve(filePath);
        if (realPath.startsWith(path2.resolve(uploadsBase))) {
          try {
            const stat = fs2.statSync(realPath);
            if (stat.isFile()) {
              const ext = path2.extname(file).toLowerCase();
              res.setHeader("Content-Type", MIME2[ext] ?? "application/octet-stream");
              const stream = fs2.createReadStream(realPath);
              stream.pipe(res.raw);
              return;
            }
          } catch {
          }
        }
      }
    }
    const contentType = req.headers["content-type"] ?? "";
    if (!contentType.includes("multipart/form-data")) return next();
    const raw = req.body;
    if (!Buffer.isBuffer(raw)) return next();
    const parts = parseMultipart(raw, contentType);
    const body = {};
    const filesByField = {};
    const originalNamesByField = {};
    for (const part of parts) {
      if (part.filename) {
        if (!fileFilter(part.mimetype, opts.allowedTypes)) {
          res.status(400).json({
            success: false,
            error: `Invalid file type. Allowed: ${opts.allowedTypes.join(", ") || "any"}`
          });
          return;
        }
        if (part.data.length > opts.sizeLimit) {
          res.status(400).json({
            success: false,
            error: "File too large"
          });
          return;
        }
        const ext = path2.extname(part.filename) || "";
        const uniqueName = `${opts.prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 9)}${ext}`;
        const filePath = path2.join(uploadDir, uniqueName);
        fs2.writeFileSync(filePath, part.data);
        const url = `${urlPrefix}/${uniqueName}`;
        if (!filesByField[part.name]) {
          filesByField[part.name] = [];
          originalNamesByField[part.name] = [];
        }
        const arr = filesByField[part.name];
        const origArr = originalNamesByField[part.name];
        const maxForField = opts.fields ? opts.fields.find((f) => f.name === part.name)?.maxCount ?? opts.maxCount : opts.multiple ? opts.maxCount : 1;
        if (arr.length >= maxForField) continue;
        arr.push(url);
        origArr.push(part.filename);
      } else {
        const val = part.data.toString("utf8");
        if (body[part.name] === void 0) body[part.name] = val;
        else if (Array.isArray(body[part.name])) body[part.name].push(val);
        else body[part.name] = [body[part.name], val];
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

// src/upload/ws-file-handler.ts
var fs3 = __toESM(require("fs"), 1);
var path3 = __toESM(require("path"), 1);
var DEFAULT_OPTIONS2 = {
  directory: "files",
  prefix: "wsfile",
  sizeLimit: 10 * 1024 * 1024,
  baseDir: process.cwd()
};
function createWsFileReceiver(options = {}) {
  const opts = { ...DEFAULT_OPTIONS2, ...options };
  const uploadDir = path3.isAbsolute(opts.directory) ? opts.directory : path3.join(opts.baseDir, "uploads", opts.directory);
  if (!fs3.existsSync(uploadDir)) fs3.mkdirSync(uploadDir, { recursive: true });
  const urlPrefix = `/uploads/${opts.directory}`;
  return (ws, packet) => {
    const state = ws._uploadState;
    if (packet.type === "file:start") {
      const filename = packet.filename ?? "upload";
      const ext = path3.extname(filename) || "";
      const uniqueName = `${opts.prefix}-${Date.now()}${ext}`;
      const filePath = path3.join(uploadDir, uniqueName);
      ws._uploadState = {
        path: filePath,
        size: 0
      };
      return;
    }
    if (packet.type === "file:chunk" && state && packet.data) {
      const buf = Buffer.from(packet.data, "base64");
      state.size += buf.length;
      if (state.size > opts.sizeLimit) {
        try {
          fs3.unlinkSync(state.path);
        } catch {
        }
        delete ws._uploadState;
        return;
      }
      fs3.appendFileSync(state.path, buf);
      return;
    }
    if (packet.type === "file:end" && state) {
      const url = `${urlPrefix}/${path3.basename(state.path)}`;
      delete ws._uploadState;
      ws.emit("file:done", { url });
    }
  };
}

// src/engine/uws-server.ts
var import_node_module = require("module");
var import_node_url = require("url");
var path5 = __toESM(require("path"), 1);

// src/engine/uws-bridge.ts
var path4 = __toESM(require("path"), 1);
var fs4 = __toESM(require("fs"), 1);
var QUERY_SEP2 = "?";
var AMP2 = "&";
var EQ2 = "=";
function parseQuery2(search) {
  if (!search || search.charAt(0) !== "?") return {};
  const out = {};
  const q = search.slice(1);
  for (const part of q.split(AMP2)) {
    const i = part.indexOf(EQ2);
    if (i === -1) {
      const k = decodeURIComponent(part.replace(/\+/g, " "));
      out[k] = out[k] === void 0 ? "" : Array.isArray(out[k]) ? out[k] : [out[k], ""];
    } else {
      const k = decodeURIComponent(part.slice(0, i).replace(/\+/g, " "));
      const v = decodeURIComponent(part.slice(i + 1).replace(/\+/g, " "));
      if (out[k] === void 0) out[k] = v;
      else if (Array.isArray(out[k])) out[k].push(v);
      else out[k] = [out[k], v];
    }
  }
  return out;
}
function parseBody(buffer, contentType) {
  const ct = contentType.toLowerCase();
  if (ct.includes("application/json")) {
    try {
      return JSON.parse(buffer.toString("utf8"));
    } catch {
      return void 0;
    }
  }
  if (ct.includes("application/x-www-form-urlencoded")) {
    const str = buffer.toString("utf8");
    const out = {};
    for (const part of str.split("&")) {
      const eq = part.indexOf("=");
      const k = decodeURIComponent(part.slice(0, eq).replace(/\+/g, " "));
      const v = eq === -1 ? "" : decodeURIComponent(part.slice(eq + 1).replace(/\+/g, " "));
      if (out[k] === void 0) out[k] = v;
      else if (Array.isArray(out[k])) out[k].push(v);
      else out[k] = [out[k], v];
    }
    return out;
  }
  return buffer.length ? buffer.toString("utf8") : void 0;
}
function createRequestContextFromUws(req, pathOnly, params) {
  const url = req.getUrl() || "/";
  const search = url.includes(QUERY_SEP2) ? url.slice(url.indexOf(QUERY_SEP2)) : "";
  let _headers = null;
  let _query = null;
  return {
    get method() {
      return (req.getMethod() || "GET").toUpperCase();
    },
    url,
    path: pathOnly,
    get headers() {
      if (_headers === null) {
        _headers = {};
        req.forEach((k, v) => {
          _headers[k.toLowerCase()] = v;
        });
      }
      return _headers;
    },
    get query() {
      if (_query === null) _query = parseQuery2(search);
      return _query;
    },
    params,
    body: void 0,
    raw: req
  };
}
function createResponseContextFromUws(res) {
  let statusCode = 200;
  let headersSent = false;
  const finishCallbacks = [];
  function emitFinish() {
    finishCallbacks.forEach((f) => f());
  }
  const raw = {
    get headersSent() {
      return headersSent;
    },
    get statusCode() {
      return statusCode;
    },
    on(ev, fn) {
      if (ev === "finish") finishCallbacks.push(fn);
      return raw;
    }
  };
  const resCtx = {
    raw,
    status(code) {
      statusCode = code;
      return resCtx;
    },
    setHeader(name, value) {
      const v = Array.isArray(value) ? value.join(", ") : String(value);
      res.writeHeader(name, v);
      return resCtx;
    },
    json(data) {
      if (headersSent) return;
      headersSent = true;
      res.cork(() => {
        res.writeStatus(`${statusCode} ${statusText(statusCode)}`);
        res.writeHeader("Content-Type", "application/json; charset=utf-8");
        res.end(JSON.stringify(data));
        emitFinish();
      });
    },
    sendPrepared(body, contentType = "application/json; charset=utf-8") {
      if (headersSent) return;
      headersSent = true;
      const buf = typeof body === "string" ? Buffer.from(body, "utf8") : body;
      res.cork(() => {
        res.writeStatus(`${statusCode} ${statusText(statusCode)}`);
        res.writeHeader("Content-Type", contentType);
        res.end(buf);
        emitFinish();
      });
    },
    text(data) {
      if (headersSent) return;
      headersSent = true;
      res.cork(() => {
        res.writeStatus(`${statusCode} ${statusText(statusCode)}`);
        res.writeHeader("Content-Type", "text/plain; charset=utf-8");
        res.end(data);
        emitFinish();
      });
    },
    redirect(url, code = 302) {
      if (headersSent) return resCtx;
      headersSent = true;
      res.cork(() => {
        res.writeStatus(`${code} ${statusText(code)}`);
        res.writeHeader("Location", url);
        res.end();
        emitFinish();
      });
      return resCtx;
    },
    error(err) {
      const payload = formatError(err);
      if (headersSent) return;
      headersSent = true;
      res.cork(() => {
        res.writeStatus(`${payload.statusCode} ${statusText(payload.statusCode)}`);
        res.writeHeader("Content-Type", "application/json; charset=utf-8");
        res.end(JSON.stringify(payload));
        emitFinish();
      });
    },
    end() {
      if (headersSent) return;
      headersSent = true;
      res.cork(() => {
        res.writeStatus(`${statusCode} ${statusText(statusCode)}`);
        res.end();
        emitFinish();
      });
    },
    async stream(iterable) {
      if (headersSent) return;
      res.writeStatus(`${statusCode} ${statusText(statusCode)}`);
      res.writeHeader("Transfer-Encoding", "chunked");
      res.writeHeader("Content-Type", "text/plain; charset=utf-8");
      headersSent = true;
      for await (const chunk of iterable) {
        const buf = typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk;
        res.write(buf);
      }
      res.end();
      emitFinish();
    },
    etag(hash) {
      res.writeHeader("ETag", hash.startsWith('"') ? hash : `"${hash}"`);
      return resCtx;
    },
    async download(filePath, filename) {
      if (headersSent) return;
      try {
        const name = filename ?? path4.basename(filePath);
        const safe = name.replace(/[^\w.-]/g, "_");
        const stream = fs4.createReadStream(filePath);
        const chunks = [];
        for await (const c of stream) chunks.push(c);
        const body = Buffer.concat(chunks);
        headersSent = true;
        res.cork(() => {
          res.writeStatus("200 OK");
          res.writeHeader("Content-Disposition", `attachment; filename="${safe}"`);
          res.end(body);
          emitFinish();
        });
      } catch {
        if (!headersSent) {
          headersSent = true;
          res.cork(() => {
            res.writeStatus("404 Not Found");
            res.writeHeader("Content-Type", "application/json");
            res.end(Buffer.from('{"message":"Not Found","statusCode":404}', "utf8"));
            emitFinish();
          });
        }
      }
    }
  };
  return resCtx;
}
function statusText(code) {
  const map = {
    200: "OK",
    201: "Created",
    204: "No Content",
    400: "Bad Request",
    401: "Unauthorized",
    403: "Forbidden",
    404: "Not Found",
    408: "Request Timeout",
    413: "Payload Too Large",
    500: "Internal Server Error"
  };
  return map[code] ?? "OK";
}

// src/engine/uws-server.ts
var import_meta = {};
var __dirname = path5.dirname((0, import_node_url.fileURLToPath)(import_meta.url));
var require2 = (0, import_node_module.createRequire)(import_meta.url);
function loadUws() {
  const uwsPath = path5.join(__dirname, "../src/uws-core/uws.js");
  return require2(uwsPath);
}
function createSocketId2() {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;
}
function serializeEvent2(event, data) {
  return JSON.stringify({ type: event, data });
}
function createUwsServer(options) {
  const { port, host, router, middlewares, wsNamespaces, maxBodySize } = options;
  const uws = loadUws();
  let uwsApp = uws.App();
  for (const [wsPath, namespace] of wsNamespaces) {
    const match = router.match("WS", wsPath);
    if (!match || match.route.kind !== "ws") continue;
    const { handlers, params } = match;
    uwsApp = uwsApp.ws(wsPath, {
      upgrade(res, req, context) {
        const userData = { ext: void 0 };
        res.upgrade(
          userData,
          req.getHeader("sec-websocket-key"),
          req.getHeader("sec-websocket-protocol"),
          req.getHeader("sec-websocket-extensions"),
          context
        );
      },
      open(ws) {
        const id = createSocketId2();
        const ns = namespace;
        const extended = {
          id,
          send(data) {
            ws.send(typeof data === "string" ? data : data);
          },
          close() {
            ws.close();
          },
          on() {
          },
          get readyState() {
            return 1;
          },
          emit(event, data) {
            ws.send(serializeEvent2(event, data));
          },
          join(roomId) {
            ns._join(id, roomId);
          },
          leave(roomId) {
            ns._leave(id, roomId);
          },
          rooms() {
            return ns._getRooms(id);
          }
        };
        const ud = ws.getUserData();
        ud.ext = extended;
        ns._add(extended);
        const pathOnly = ws.url ?? wsPath;
        const reqCtx = createRequestContextFromUws(
          { getUrl: () => pathOnly, getMethod: () => "GET", getHeader: () => "", forEach: () => {
          } },
          pathOnly,
          params
        );
        handlers.open?.(extended, reqCtx, namespace);
      },
      message(ws, message, _isBinary) {
        const ud = ws.getUserData();
        const ext = ud.ext;
        if (!ext) return;
        const raw = Buffer.from(message);
        const str = raw.toString();
        if (str === "pong") return;
        try {
          const p = JSON.parse(str);
          if (p.type === "_ack") {
            namespace._deliverAck(p.ackId, p.data);
            return;
          }
          if (p.type === "_recover" && p.lastEventId != null) {
            const events = namespace._getEventsAfter(p.lastEventId);
            for (const e of events) {
              ws.send(JSON.stringify(e));
            }
            return;
          }
        } catch {
        }
        handlers.message?.(ext, raw, namespace);
      },
      close(ws) {
        const ud = ws.getUserData();
        const ext = ud.ext;
        if (ext) {
          namespace._remove(ext);
          handlers.close?.(ext);
        }
      }
    });
  }
  uwsApp = uwsApp.any("/*", (res, req) => {
    const url = req.getUrl() || "/";
    const pathOnly = url.includes("?") ? url.slice(0, url.indexOf("?")) : url;
    const method = (req.getMethod() || "GET").toUpperCase();
    const contentType = req.getHeader("content-type") ?? "";
    const contentLength = req.getHeader("content-length");
    res.onAborted(() => {
    });
    if (method === "OPTIONS" && middlewares.length > 0) {
      const reqCtx = createRequestContextFromUws(req, pathOnly, {});
      const resCtx = createResponseContextFromUws(res);
      const final = () => {
        if (!resCtx.raw.headersSent) {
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
        res.end(JSON.stringify({ message: "Not Found", statusCode: 404 }));
      });
      return;
    }
    const { route, params } = match;
    if (route.kind === "sse") {
      const reqCtx = createRequestContextFromUws(req, pathOnly, params);
      const resCtx = createResponseContextFromUws(res);
      res.writeStatus("200 OK");
      res.writeHeader("Content-Type", "text/event-stream");
      res.writeHeader("Cache-Control", "no-cache");
      res.writeHeader("Connection", "keep-alive");
      const stream = createSseStreamForUws(res);
      const final = () => {
        Promise.resolve(route.streamFactory(stream, reqCtx)).catch(() => {
        });
      };
      runMiddleware(middlewares, reqCtx, resCtx, final);
      return;
    }
    if (route.kind === "http") {
      const reqCtx = createRequestContextFromUws(req, pathOnly, params);
      const resCtx = createResponseContextFromUws(res);
      const handler = route.handler;
      const streamBody = route.streamBody === true;
      const bodySchema = route.bodySchema;
      const querySchema = route.querySchema;
      const runHandler = async (bodyBuf) => {
        if (bodyBuf !== void 0 && !streamBody) {
          reqCtx.body = contentType.includes("multipart/form-data") ? bodyBuf : parseBody(bodyBuf, contentType);
        }
        const final = async () => {
          if (resCtx.raw.headersSent) return;
          try {
            if (querySchema) {
              try {
                querySchema.parse(reqCtx.query);
              } catch (e) {
                const err = e;
                resCtx.status(400);
                resCtx.json({
                  message: "Validation failed",
                  errors: (Array.isArray(err.issues) ? err.issues : null) ?? [{ message: String(e) }]
                });
                return;
              }
            }
            if (bodySchema && reqCtx.body !== void 0) {
              try {
                reqCtx.body = bodySchema.parse(reqCtx.body);
              } catch (e) {
                const err = e;
                resCtx.status(400);
                resCtx.json({
                  message: "Validation failed",
                  errors: (Array.isArray(err.issues) ? err.issues : null) ?? [{ message: String(e) }]
                });
                return;
              }
            }
            await handler(reqCtx, resCtx);
            if (!resCtx.raw.headersSent) resCtx.end();
          } catch (err) {
            if (!resCtx.raw.headersSent) resCtx.error(err);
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
            res.end(JSON.stringify({ message: "Payload Too Large", statusCode: 413 }));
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
      const chunks = [];
      res.onData((chunk, isLast) => {
        chunks.push(Buffer.from(chunk));
        if (isLast) {
          runHandler(Buffer.concat(chunks));
        }
      });
    }
  });
  return uwsApp;
}
function createSseStreamForUws(res) {
  const CRLF3 = "\r\n";
  return {
    send(event) {
      if (event.type) res.write(`event: ${event.type}${CRLF3}`);
      if (event.id != null) res.write(`id: ${String(event.id)}${CRLF3}`);
      if (event.retry != null) res.write(`retry: ${event.retry}${CRLF3}`);
      const data = typeof event.data === "object" ? JSON.stringify(event.data) : String(event.data ?? "");
      if (data) {
        for (const line of data.split("\n")) {
          res.write(`data: ${line}${CRLF3}`);
        }
      }
      res.write(CRLF3);
    },
    comment(data) {
      res.write(`: ${data}${CRLF3}`);
    },
    close() {
      res.end();
    }
  };
}

// src/core/server.ts
var import_meta2 = {};
var require3 = (0, import_node_module2.createRequire)(import_meta2.url);
var NOT_FOUND_BODY = Buffer.from('{"message":"Not Found","statusCode":404}', "utf8");
var PAYLOAD_TOO_LARGE_BODY = Buffer.from('{"message":"Payload Too Large","statusCode":413}', "utf8");
var REQUEST_TIMEOUT_BODY = Buffer.from('{"message":"Request Timeout","statusCode":408,"code":"ETIMEDOUT"}', "utf8");
var MAX_SINGLE_READ = 64 * 1024;
function readBody(raw) {
  const cl = raw.headers["content-length"];
  const len = cl ? parseInt(String(cl), 10) : NaN;
  if (!isNaN(len) && len >= 0 && len <= MAX_SINGLE_READ) {
    return new Promise((resolve3, reject) => {
      const buf = Buffer.allocUnsafe(len);
      let offset = 0;
      raw.on("data", (chunk) => {
        const toCopy = Math.min(chunk.length, len - offset);
        if (toCopy > 0) chunk.copy(buf, offset, 0, toCopy);
        offset += chunk.length;
      });
      raw.on("end", () => resolve3(offset >= len ? buf : buf.subarray(0, offset)));
      raw.on("error", reject);
    });
  }
  return new Promise((resolve3, reject) => {
    const chunks = [];
    raw.on("data", (chunk) => chunks.push(chunk));
    raw.on("end", () => resolve3(Buffer.concat(chunks)));
    raw.on("error", reject);
  });
}
function parseBody2(buffer, contentType) {
  const ct = contentType.toLowerCase();
  if (ct.includes("application/json")) {
    try {
      return JSON.parse(buffer.toString("utf8"));
    } catch {
      return void 0;
    }
  }
  if (ct.includes("application/x-www-form-urlencoded")) {
    const str = buffer.toString("utf8");
    const out = {};
    for (const part of str.split("&")) {
      const eq = part.indexOf("=");
      const k = decodeURIComponent(part.slice(0, eq).replace(/\+/g, " "));
      const v = eq === -1 ? "" : decodeURIComponent(part.slice(eq + 1).replace(/\+/g, " "));
      out[k] = v;
    }
    return out;
  }
  return buffer.length ? buffer.toString("utf8") : void 0;
}
function createServer2(options = {}) {
  const port = options.port ?? 3e3;
  const host = options.host ?? "0.0.0.0";
  const timeout = options.timeout ?? 3e4;
  const maxBodySize = options.maxBodySize;
  const debug = options.debug === true;
  const useHttp2 = Boolean(options.http2);
  const wsEnabled = (options.ws ?? false) && !useHttp2;
  const pingInterval = options.pingInterval ?? 25e3;
  const useUws = options.engine !== "node" && !useHttp2 && options.server == null && options.transport == null;
  const middlewares = [];
  if (debug) {
    middlewares.push((req, res, next) => {
      const start = Date.now();
      res.raw.on("finish", () => {
        const duration = Date.now() - start;
        const status = res.raw.statusCode ?? 0;
        const slow = duration > 1e3 ? " [SLOW]" : "";
        console.log(`[uninet] ${req.method} ${req.path} ${status} ${duration}ms${slow}`);
      });
      return next();
    });
  }
  const router = new Router();
  const wsNamespaces = /* @__PURE__ */ new Map();
  let httpServer = useUws ? null : options.server ?? null;
  const createdServer = !options.server && !useUws;
  let uwsApp = null;
  if (!useUws && !httpServer) {
    if (useHttp2) {
      const http2 = require3("node:http2");
      httpServer = typeof options.http2 === "object" && options.http2.key && options.http2.cert ? http2.createSecureServer({ key: options.http2.key, cert: options.http2.cert }) : http2.createServer();
    } else if (options.transport) {
      httpServer = options.transport.createServer();
    } else {
      httpServer = defaultTransport.createServer();
    }
  }
  const handleRequest = (req, res) => {
    const path7 = (req.url ?? "/").includes("?") ? (req.url ?? "/").slice(0, (req.url ?? "/").indexOf("?")) : req.url ?? "/";
    const method = (req.method ?? "GET").toUpperCase();
    if (method === "OPTIONS" && middlewares.length > 0) {
      const reqCtx = createRequestContext(req, path7, {});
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
    const match = router.match(method, path7);
    if (!match) {
      res.statusCode = 404;
      res.setHeader("Content-Type", "application/json");
      res.end(NOT_FOUND_BODY);
      return;
    }
    const { route, params } = match;
    if (route.kind === "sse") {
      const reqCtx = createRequestContext(req, path7, params);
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
      const reqCtx = createRequestContext(req, path7, params);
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
              const err = e;
              const issues = err.issues ?? err.errors;
              if (issues && Array.isArray(issues)) {
                resCtx.status(400).json({ message: "Validation failed", errors: issues });
              } else {
                resCtx.status(400).json({
                  message: err.message ?? "Validation failed",
                  errors: [{ message: String(e) }]
                });
              }
              return;
            }
          }
          if (bodySchema && reqCtx.body !== void 0) {
            try {
              reqCtx.body = bodySchema.parse(reqCtx.body);
            } catch (e) {
              const err = e;
              const issues = err.issues ?? err.errors;
              if (issues && Array.isArray(issues)) {
                resCtx.status(400).json({ message: "Validation failed", errors: issues });
              } else {
                resCtx.status(400).json({
                  message: err.message ?? "Validation failed",
                  errors: [{ message: String(e) }]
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
            const contentType = req.headers["content-type"] ?? "";
            const bodyBuf = await readBody(req);
            reqCtx.body = contentType.includes("multipart/form-data") ? bodyBuf : parseBody2(bodyBuf, contentType);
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
  const onRequest = (req, res) => handleRequest(req, res);
  if (httpServer) {
    if (createdServer) {
      httpServer.on("request", onRequest);
    } else {
      httpServer.on("request", onRequest);
    }
  }
  const app = {
    get server() {
      if (useUws) return void 0;
      return httpServer ?? void 0;
    },
    getRouter() {
      return router;
    },
    use(mw) {
      middlewares.push(mw);
      return app;
    },
    get(path7, handler, options2) {
      router.addHttp("GET", path7, handler, options2);
      return app;
    },
    post(path7, handler, options2) {
      router.addHttp("POST", path7, handler, options2);
      return app;
    },
    put(path7, handler, options2) {
      router.addHttp("PUT", path7, handler, options2);
      return app;
    },
    delete(path7, handler, options2) {
      router.addHttp("DELETE", path7, handler, options2);
      return app;
    },
    patch(path7, handler, options2) {
      router.addHttp("PATCH", path7, handler, options2);
      return app;
    },
    upload(path7, opts) {
      const { handler, wsPath, ...uploadOpts } = opts;
      app.use(createUpload(uploadOpts));
      app.post(path7, handler);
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
          open() {
          },
          message(ws, data) {
            try {
              const p = JSON.parse(data.toString());
              fileReceiver(ws, p);
            } catch {
            }
          },
          close() {
          },
          error() {
          }
        }, namespace);
      }
      return app;
    },
    prefix(prefixPath, fn) {
      const p = prefixPath.endsWith("/") ? prefixPath.slice(0, -1) : prefixPath;
      const r = {
        get: (path7, h, o) => router.addHttp("GET", p + (path7.startsWith("/") ? path7 : "/" + path7), h, o),
        post: (path7, h, o) => router.addHttp("POST", p + (path7.startsWith("/") ? path7 : "/" + path7), h, o),
        put: (path7, h, o) => router.addHttp("PUT", p + (path7.startsWith("/") ? path7 : "/" + path7), h, o),
        delete: (path7, h, o) => router.addHttp("DELETE", p + (path7.startsWith("/") ? path7 : "/" + path7), h, o),
        patch: (path7, h, o) => router.addHttp("PATCH", p + (path7.startsWith("/") ? path7 : "/" + path7), h, o)
      };
      fn(r);
      return app;
    },
    ws(path7, handlers, wsOptions) {
      const recoverySize = options.recoveryBufferSize ?? 100;
      const namespace = createWsNamespace(path7, recoverySize, wsOptions?.adapter);
      wsNamespaces.set(path7, namespace);
      router.addWs(path7, handlers, namespace);
      const ns = namespace;
      router.addHttp("GET", `${path7}/poll`, (req, res) => {
        const lastEventId = req.query.lastEventId ?? "";
        const events = ns._getEventsAfter(lastEventId);
        res.json(events);
      });
      router.addHttp("POST", `${path7}/emit`, (req, res) => {
        const body = req.body;
        if (body?.type) ns._broadcastPayload({ type: body.type, data: body.data, ackId: body.ackId });
        res.status(204).end();
      });
      return app;
    },
    getWsNamespace(path7) {
      return wsNamespaces.get(path7);
    },
    sse(path7, streamFactory) {
      router.addSse(path7, streamFactory);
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
          recoveryBufferSize: options.recoveryBufferSize ?? 100
        });
        return new Promise((resolve3, reject) => {
          uwsApp.listen(host, port, (token) => {
            if (token) resolve3();
            else reject(new Error("uWS failed to listen"));
          });
        });
      }
      if (wsEnabled && httpServer && "on" in httpServer) {
        await createWsServer(httpServer, (p) => router.matchWs(p), {
          pingInterval: options.pingInterval ?? pingInterval,
          perMessageDeflate: options.wsCompression ?? false
        });
      }
      return new Promise((resolve3, reject) => {
        if (!createdServer) {
          resolve3();
          return;
        }
        httpServer.listen(port, host, () => resolve3());
        if (httpServer && "on" in httpServer) httpServer.on("error", reject);
      });
    },
    async close() {
      if (uwsApp) {
        uwsApp.close();
        uwsApp = null;
        return;
      }
      return new Promise((resolve3, reject) => {
        if (!httpServer) {
          resolve3();
          return;
        }
        if (!createdServer) {
          if ("removeAllListeners" in httpServer) httpServer.removeAllListeners("request");
          resolve3();
          return;
        }
        httpServer.close((err) => err ? reject(err) : resolve3());
        httpServer = null;
      });
    }
  };
  return app;
}

// src/core/body-parser.ts
function bodyParser() {
  return (_req, _res, next) => next();
}

// src/core/cookie-parser.ts
var import_meta3 = {};
function parseCookie(header) {
  const out = {};
  if (!header) return out;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    const name = decodeURIComponent(part.slice(0, eq).trim());
    const value = decodeURIComponent(part.slice(eq + 1).trim());
    out[name] = value;
  }
  return out;
}
function serializeCookie(name, value, options = {}) {
  let s = `${encodeURIComponent(name)}=${encodeURIComponent(value)}`;
  if (options.maxAge != null) s += `; Max-Age=${options.maxAge}`;
  if (options.expires) s += `; Expires=${options.expires.toUTCString()}`;
  if (options.path) s += `; Path=${options.path}`;
  if (options.domain) s += `; Domain=${options.domain}`;
  if (options.secure) s += "; Secure";
  if (options.httpOnly) s += "; HttpOnly";
  if (options.sameSite) s += `; SameSite=${options.sameSite}`;
  return s;
}
function cookieParser(secret) {
  return (req, res, next) => {
    const header = req.headers["cookie"] ?? "";
    req.cookies = parseCookie(header);
    res.cookie = function(name, value, options) {
      const v = secret && options?.signed ? sign(value, secret) : value;
      const existing = res.raw.getHeader("Set-Cookie");
      const arr = existing ? Array.isArray(existing) ? existing : [existing] : [];
      arr.push(serializeCookie(name, v, options));
      res.raw.setHeader("Set-Cookie", arr);
      return res;
    };
    res.clearCookie = function(name, options) {
      res.raw.setHeader(
        "Set-Cookie",
        serializeCookie(name, "", { ...options, maxAge: 0, path: options?.path ?? "/" })
      );
      return res;
    };
    return next();
  };
}
function sign(value, secret) {
  const crypto2 = getCrypto();
  if (!crypto2) return value;
  const h = crypto2.createHmac("sha256", secret);
  h.update(value);
  return `s:${value}.${h.digest("hex").slice(0, 32)}`;
}
function getCrypto() {
  try {
    if (typeof require !== "undefined") return require("crypto");
  } catch {
  }
  try {
    const { createRequire: createRequire3 } = require("module");
    const u = typeof import_meta3 !== "undefined" && import_meta3.url || "";
    return createRequire3(u)("node:crypto");
  } catch {
    return null;
  }
}

// src/core/cors.ts
var DEFAULT_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"];
var DEFAULT_HEADERS = ["Content-Type", "Authorization", "X-Requested-With", "Accept"];
function cors(options = {}) {
  const {
    origin = "*",
    methods = DEFAULT_METHODS,
    allowedHeaders = DEFAULT_HEADERS,
    exposedHeaders = [],
    credentials = false,
    maxAge = 86400
  } = options;
  return (req, res, next) => {
    const reqOrigin = req.headers["origin"];
    let acOrigin;
    if (typeof origin === "function") {
      acOrigin = origin(reqOrigin) || void 0;
    } else if (Array.isArray(origin)) {
      acOrigin = reqOrigin && origin.includes(reqOrigin) ? reqOrigin : origin[0];
    } else {
      acOrigin = origin === "*" && !credentials ? "*" : reqOrigin ?? origin;
    }
    res.setHeader("Access-Control-Allow-Origin", acOrigin ?? "*");
    res.setHeader("Access-Control-Allow-Methods", methods.join(", "));
    res.setHeader("Access-Control-Allow-Headers", allowedHeaders.join(", "));
    if (exposedHeaders.length) res.setHeader("Access-Control-Expose-Headers", exposedHeaders.join(", "));
    if (credentials) res.setHeader("Access-Control-Allow-Credentials", "true");
    if (maxAge != null) res.setHeader("Access-Control-Max-Age", String(maxAge));
    if (req.method === "OPTIONS") {
      res.status(204).end();
      return;
    }
    return next();
  };
}

// src/core/body-validator.ts
function bodyValidator(schema) {
  return (req, res, next) => {
    try {
      req.body = schema.parse(req.body);
      return next();
    } catch (e) {
      const err = e;
      const issues = err.issues ?? err.errors;
      if (issues && Array.isArray(issues)) {
        res.status(400).json({ message: "Validation failed", errors: issues });
      } else {
        res.status(400).json({
          message: err.message ?? "Validation failed",
          errors: [{ message: String(err) }]
        });
      }
      return;
    }
  };
}

// src/core/query-validator.ts
function queryValidator(schema) {
  return (req, res, next) => {
    try {
      schema.parse(req.query);
      return next();
    } catch (e) {
      const err = e;
      const issues = err.issues ?? err.errors;
      if (issues && Array.isArray(issues)) {
        res.status(400).json({ message: "Query validation failed", errors: issues });
      } else {
        res.status(400).json({
          message: err.message ?? "Query validation failed",
          errors: [{ message: String(e) }]
        });
      }
      return;
    }
  };
}

// src/core/rate-limit.ts
function matchesIgnore(path7, ignorePaths) {
  if (!ignorePaths?.length) return false;
  return ignorePaths.some((p) => path7 === p || p.endsWith("*") && path7.startsWith(p.slice(0, -1)));
}
var store = /* @__PURE__ */ new Map();
function prune() {
  const now = Date.now();
  for (const [k, v] of store.entries()) {
    if (v.resetAt <= now) store.delete(k);
  }
}
function getPathConfig(path7, opts) {
  const def = opts.default ?? { windowMs: opts.windowMs ?? 6e4, max: opts.max ?? 200 };
  if (!opts.paths) return def;
  const pc = opts.paths[path7];
  if (pc) return { windowMs: pc.windowMs ?? def.windowMs, max: pc.max };
  return def;
}
function rateLimit(options) {
  const { key: keyFn } = options;
  const getKey = keyFn ?? ((req) => {
    const forwarded = req.headers["x-forwarded-for"];
    const ip = typeof forwarded === "string" ? forwarded.split(",")[0]?.trim() : forwarded;
    return ip ?? req.raw?.socket?.remoteAddress ?? req.path ?? "unknown";
  });
  return (req, res, next) => {
    if (matchesIgnore(req.path ?? "", options.ignorePaths)) return next();
    const path7 = req.path ?? "";
    const { windowMs, max } = getPathConfig(path7, options);
    if (store.size > 1e4) prune();
    const k = options.paths ? getKey(req) + "::" + path7 : getKey(req);
    const now = Date.now();
    let entry = store.get(k);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + windowMs };
      store.set(k, entry);
    }
    entry.count++;
    const remaining = Math.max(0, max - entry.count);
    res.setHeader("X-RateLimit-Limit", String(max));
    res.setHeader("X-RateLimit-Remaining", String(remaining));
    if (entry.count > max) {
      res.setHeader("Retry-After", String(Math.ceil((entry.resetAt - now) / 1e3)));
      res.status(429).json({
        message: "Too Many Requests",
        statusCode: 429,
        code: "RATE_LIMIT_EXCEEDED"
      });
      return;
    }
    return next();
  };
}

// src/core/access-log.ts
function matchesIgnore2(path7, ignorePaths) {
  if (!ignorePaths?.length) return false;
  return ignorePaths.some((p) => path7 === p || p.endsWith("*") && path7.startsWith(p.slice(0, -1)));
}
function accessLog(options = {}) {
  const { format = "short", stream = process.stdout, ignorePaths } = options;
  return (req, res, next) => {
    if (matchesIgnore2(req.path ?? "", ignorePaths)) return next();
    const start = Date.now();
    const onFinish = () => {
      const status = res.raw.statusCode ?? 0;
      const duration = Date.now() - start;
      if (format === "short") {
        stream.write(`${req.method} ${req.path} ${status} ${duration}ms
`);
      } else {
        const date = (/* @__PURE__ */ new Date()).toISOString();
        const referrer = req.headers["referer"] ?? req.headers["referrer"] ?? "-";
        const ua = req.headers["user-agent"] ?? "-";
        stream.write(`${req.method} ${req.path} ${status} ${duration}ms - ${date} "${referrer}" "${ua}"
`);
      }
    };
    res.raw.on("finish", onFinish);
    return next();
  };
}

// src/core/security-headers.ts
var DEFAULT_HSTS_MAX_AGE = 31536e3;
function securityHeaders(options = {}) {
  const {
    hsts = false,
    hstsMaxAge = DEFAULT_HSTS_MAX_AGE,
    noSniff = true,
    frameOptions = "DENY",
    xssFilter = false
  } = options;
  return (_req, res, next) => {
    if (noSniff) res.setHeader("X-Content-Type-Options", "nosniff");
    if (frameOptions) res.setHeader("X-Frame-Options", frameOptions);
    res.setHeader("X-XSS-Protection", xssFilter ? "1; mode=block" : "0");
    if (hsts) res.setHeader("Strict-Transport-Security", `max-age=${hstsMaxAge}; includeSubDomains`);
    return next();
  };
}

// src/core/request-id.ts
var crypto = __toESM(require("crypto"), 1);
function defaultGenerator() {
  return crypto.randomUUID();
}
function requestId(options = {}) {
  const { headerName = "x-request-id", generator = defaultGenerator } = options;
  const headerLower = headerName.toLowerCase();
  return (req, res, next) => {
    const existing = req.headers[headerLower];
    const id = typeof existing === "string" && existing.length > 0 ? existing : generator();
    req.requestId = id;
    res.setHeader(headerName, id);
    return next();
  };
}

// src/core/health.ts
async function runCheck(fn, ms) {
  const timer = new Promise(
    (_, reject) => setTimeout(() => reject(new Error("timeout")), ms)
  );
  try {
    const v = await Promise.race([Promise.resolve(fn()), timer]);
    return Boolean(v);
  } catch {
    return false;
  }
}
function health(options = {}) {
  const { ready, checks, timeout = 5e3 } = options;
  return async (_req, res) => {
    try {
      if (checks && Object.keys(checks).length > 0) {
        const results = {};
        let allOk = true;
        for (const [name, fn] of Object.entries(checks)) {
          const ok2 = await runCheck(fn, timeout);
          results[name] = ok2 ? "ok" : "timeout";
          if (!ok2) allOk = false;
        }
        if (allOk) res.status(200).json({ status: "ok", checks: results });
        else res.status(503).json({ status: "degraded", checks: results });
        return;
      }
      const ok = await Promise.resolve(ready?.() ?? true);
      if (ok) res.status(200).json({ status: "ok" });
      else res.status(503).json({ status: "unavailable" });
    } catch {
      res.status(503).json({ status: "unavailable" });
    }
  };
}

// src/core/graceful-shutdown.ts
var DEFAULT_SIGNALS = ["SIGTERM", "SIGINT"];
function gracefulShutdown(app, options = {}) {
  const { signals = DEFAULT_SIGNALS, onClosed } = options;
  const cleanup = () => {
    for (const sig of signals) {
      process.removeListener(sig, handler);
    }
  };
  const handler = async () => {
    cleanup();
    try {
      const closePromise = app.close();
      const result = options.drainTimeout != null && options.drainTimeout > 0 ? await Promise.race([
        closePromise,
        new Promise((r) => setTimeout(() => r("timeout"), options.drainTimeout))
      ]) : await closePromise;
      if (result === "timeout") {
        console.warn("[uninet] Graceful shutdown: drain timeout reached, some connections may remain open.");
      }
      onClosed?.();
    } catch (err) {
      console.error("Graceful shutdown error:", err);
      process.exitCode = 1;
      onClosed?.();
    }
  };
  for (const sig of signals) {
    process.on(sig, handler);
  }
  return cleanup;
}

// src/core/static-files.ts
var fs5 = __toESM(require("fs"), 1);
var path6 = __toESM(require("path"), 1);
var MIME = {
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
  ".txt": "text/plain"
};
function getContentType(filePath) {
  const ext = path6.extname(filePath).toLowerCase();
  return MIME[ext] ?? "application/octet-stream";
}
function createStatic(options) {
  const { routePrefix, directory, etag = true, spa = false } = options;
  const prefix = routePrefix.endsWith("/") ? routePrefix : routePrefix + "/";
  const dirResolved = path6.resolve(directory);
  return async (req, res, next) => {
    if (req.method !== "GET" && req.method !== "HEAD") return next();
    if (!req.path.startsWith(prefix) && req.path !== routePrefix) return next();
    const suffix = req.path === routePrefix ? "" : req.path.slice(prefix.length);
    const decoded = decodeURIComponent(suffix);
    if (decoded.includes("..")) {
      res.status(400).json({ message: "Bad Request", statusCode: 400 });
      return;
    }
    const filePath = path6.join(dirResolved, decoded || "index.html");
    const realPath = path6.resolve(filePath);
    if (!realPath.startsWith(dirResolved)) {
      res.status(403).json({ message: "Forbidden", statusCode: 403 });
      return;
    }
    let stat;
    try {
      stat = fs5.statSync(realPath);
    } catch {
      if (spa) {
        const index = path6.join(dirResolved, "index.html");
        try {
          const indexStat = fs5.statSync(index);
          if (indexStat.isFile()) {
            const content = fs5.readFileSync(index);
            res.setHeader("Content-Type", "text/html");
            if (etag) res.setHeader("ETag", `"${indexStat.size}-${indexStat.mtimeMs}"`);
            res.raw.end(content);
            return;
          }
        } catch {
        }
      }
      return next();
    }
    if (stat.isDirectory()) {
      const index = path6.join(realPath, "index.html");
      try {
        const indexStat = fs5.statSync(index);
        if (indexStat.isFile()) {
          const content = fs5.readFileSync(index);
          res.setHeader("Content-Type", getContentType(index));
          if (etag) res.setHeader("ETag", `"${indexStat.size}-${indexStat.mtimeMs}"`);
          res.raw.end(content);
          return;
        }
      } catch {
      }
      res.status(403).json({ message: "Forbidden", statusCode: 403 });
      return;
    }
    const contentType = getContentType(realPath);
    res.setHeader("Content-Type", contentType);
    if (etag) res.setHeader("ETag", `"${stat.size}-${stat.mtimeMs}"`);
    const stream = fs5.createReadStream(realPath);
    stream.pipe(res.raw);
  };
}

// src/core/compress.ts
var zlib = __toESM(require("zlib"), 1);
function compress(options = {}) {
  const threshold = options.threshold ?? 1024;
  return (req, res, next) => {
    const acceptEncoding = (req.headers["accept-encoding"] ?? "").toLowerCase();
    if (!acceptEncoding.includes("gzip")) return next();
    const raw = res.raw;
    const originalEnd = raw.end.bind(raw);
    raw.end = function(chunk, encodingOrCb, cb) {
      const callback = typeof encodingOrCb === "function" ? encodingOrCb : cb;
      const enc = typeof encodingOrCb === "string" ? encodingOrCb : void 0;
      if (chunk == null) {
        return originalEnd(chunk, enc, callback);
      }
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, enc || "utf8");
      if (buf.length < threshold) {
        return originalEnd(chunk, enc, callback);
      }
      zlib.gzip(buf, (err, compressed) => {
        if (err) {
          originalEnd(chunk, enc, callback);
          return;
        }
        raw.setHeader("Content-Encoding", "gzip");
        raw.setHeader("Content-Length", String(compressed.length));
        originalEnd(compressed, callback);
      });
      return raw;
    };
    return next();
  };
}

// src/core/sticky.ts
function getStickyKey(req, headerName = "x-session-id") {
  const v = req.headers[headerName];
  return typeof v === "string" && v.length > 0 ? v : void 0;
}

// src/core/structured-log.ts
var import_node_crypto = require("crypto");
var defaultLog = (payload, stream) => {
  stream.write(JSON.stringify(payload) + "\n");
};
function structuredLog(options = {}) {
  const {
    useTraceIdHeader = true,
    traceIdHeader = "x-trace-id",
    injectResponseHeaders = true,
    responseTraceHeader = "x-trace-id",
    responseSpanHeader = "x-span-id",
    stream = process.stdout
  } = options;
  const logFn = options.log ?? ((p) => defaultLog(p, stream));
  return (req, res, next) => {
    const traceId = useTraceIdHeader && req.headers[traceIdHeader] ? String(req.headers[traceIdHeader]).trim() : (0, import_node_crypto.randomUUID)();
    const spanId = (0, import_node_crypto.randomUUID)();
    const span = { traceId, spanId };
    req.span = span;
    res.span = span;
    if (injectResponseHeaders && !res.raw.headersSent) {
      res.setHeader(responseTraceHeader, traceId);
      res.setHeader(responseSpanHeader, spanId);
    }
    const start = Date.now();
    const onFinish = () => {
      const statusCode = res.raw.statusCode ?? 0;
      const durationMs = Date.now() - start;
      logFn({ traceId, spanId, method: req.method, path: req.path, statusCode, durationMs });
    };
    res.raw.on("finish", onFinish);
    return next();
  };
}

// src/core/test-client.ts
async function createTestClient(app) {
  const server = app.server;
  if (!server) throw new Error("uninet: createTestClient requires app.server. Ensure app has been created with createServer().");
  try {
    const { default: supertest } = await import("supertest");
    return supertest(server);
  } catch {
    throw new Error("uninet: createTestClient requires optional dependency 'supertest'. Install with: npm install supertest");
  }
}

// src/core/stream-to-file.ts
var fs6 = __toESM(require("fs"), 1);
var import_promises = require("stream/promises");
async function streamToFile(stream, filePath) {
  const writeStream = fs6.createWriteStream(filePath);
  await (0, import_promises.pipeline)(stream, writeStream);
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  HttpError,
  Router,
  accessLog,
  bodyParser,
  bodyValidator,
  compress,
  cookieParser,
  cors,
  createError,
  createRequestContext,
  createResponseContext,
  createServer,
  createSseStream,
  createStatic,
  createTestClient,
  createUpload,
  createWsFileReceiver,
  createWsNamespace,
  createWsServer,
  defaultTransport,
  formatError,
  getStickyKey,
  gracefulShutdown,
  health,
  isHttpError,
  queryValidator,
  rateLimit,
  requestId,
  runMiddleware,
  securityHeaders,
  streamToFile,
  structuredLog
});
