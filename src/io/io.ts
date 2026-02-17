/**
 * Socket.IO-style simple `io` API: single default namespace, use anywhere.
 * No app.ws() needed when using default io; io.on("connection", ...), io.emit(req, ...), io.broadcast(...).
 */

import type { WsNamespaceInternal } from "../ws/ws-namespace.js";
import type { WsSocketExtended, WsEmitOptions } from "../types.js";

const DEFAULT_IO_PATH = "/";

/** Request-like with optional socketId (for io.emit(req, event, data)) */
export interface ReqWithSocketId {
  socketId?: string;
}

/** Socket adapter passed to io.on("connection", (socket) => ...). Client events via socket.on("event", fn). */
export interface IoSocket {
  readonly id: string;
  emit(event: string, data?: unknown): void;
  join(roomId: string): void;
  leave(roomId: string): void;
  rooms(): string[];
  on(event: string, fn: (data?: unknown) => void): void;
}

/** Io API: emit(req), broadcast, to(), has, join, leave, rooms, socketIds, count, on("connection"). */
export interface IoAPI {
  emit(req: ReqWithSocketId, event: string, data?: unknown): void;
  broadcast(event: string, data?: unknown, options?: WsEmitOptions): void;
  broadcastExcept(reqOrSocketId: ReqWithSocketId | string, event: string, data?: unknown): void;
  to(socketIdOrRoomId: string | string[]): { emit(event: string, data?: unknown, options?: WsEmitOptions): void };
  has(socketId: string): boolean;
  join(socketId: string, roomId: string): void;
  leave(socketId: string, roomId: string): void;
  rooms(socketId: string): string[];
  socketIds(): string[];
  count(): number;
  on(event: "connection", cb: (socket: IoSocket) => void): void;
}

let _defaultNs: WsNamespaceInternal | null = null;
const _connectionHandlers: Array<(socket: IoSocket) => void> = [];
const _socketAdapterByExt = new Map<WsSocketExtended, IoSocket>();

function getNs(): WsNamespaceInternal | null {
  return _defaultNs;
}

/** Emit to one socket; no-op if socket not found (no error). */
function emitToSocket(ns: WsNamespaceInternal, socketId: string, event: string, data?: unknown, options?: WsEmitOptions): void {
  if (!ns._getSocket(socketId)) return;
  ns.to(socketId).emit(event, data, options);
}

/** Broadcast to all except optional socketId. */
function broadcastExcept(ns: WsNamespaceInternal, exceptSocketId: string | undefined, event: string, data?: unknown): void {
  const ids = ns.socketIds();
  for (const id of ids) {
    if (id === exceptSocketId) continue;
    ns.to(id).emit(event, data);
  }
}

function createIo(): IoAPI {
  return {
    emit(req: ReqWithSocketId, event: string, data?: unknown): void {
      const ns = getNs();
      const id = req?.socketId;
      if (!ns || !id) return;
      emitToSocket(ns, id, event, data);
    },
    broadcast(event: string, data?: unknown, options?: WsEmitOptions): void {
      const ns = getNs();
      if (!ns) return;
      ns.broadcast(event, data, options);
    },
    broadcastExcept(reqOrSocketId: ReqWithSocketId | string, event: string, data?: unknown): void {
      const ns = getNs();
      if (!ns) return;
      const except =
        typeof reqOrSocketId === "string"
          ? reqOrSocketId
          : (reqOrSocketId as ReqWithSocketId)?.socketId;
      broadcastExcept(ns, except, event, data);
    },
    to(socketIdOrRoomIdOrArray: string | string[]): { emit(event: string, data?: unknown, options?: WsEmitOptions): void } {
      const ns = getNs();
      const ids = Array.isArray(socketIdOrRoomIdOrArray)
        ? socketIdOrRoomIdOrArray
        : [socketIdOrRoomIdOrArray];
      return {
        emit(ev: string, d?: unknown, options?: WsEmitOptions): void {
          if (!ns) return;
          for (const id of ids) {
            ns.to(id).emit(ev, d, options);
          }
        },
      };
    },
    has(socketId: string): boolean {
      const ns = getNs();
      return ns ? !!ns._getSocket(socketId) : false;
    },
    join(socketId: string, roomId: string): void {
      const ns = getNs();
      if (!ns) return;
      ns._join(socketId, roomId);
    },
    leave(socketId: string, roomId: string): void {
      const ns = getNs();
      if (!ns) return;
      ns._leave(socketId, roomId);
    },
    rooms(socketId: string): string[] {
      const ns = getNs();
      return ns ? ns._getRooms(socketId) : [];
    },
    socketIds(): string[] {
      const ns = getNs();
      return ns ? ns.socketIds() : [];
    },
    count(): number {
      const ns = getNs();
      return ns ? ns.count() : 0;
    },
    on(event: "connection", cb: (socket: IoSocket) => void): void {
      if (event === "connection") _connectionHandlers.push(cb);
    },
  };
}

let _io: IoAPI | null = null;
function getIo(): IoAPI {
  if (!_io) _io = createIo();
  return _io;
}

/** Set by createServer when ws: true. Do not call from app code. */
export function setDefaultNamespace(ns: WsNamespaceInternal | null): void {
  _defaultNs = ns;
}

/** For default WS handlers: create socket adapter and fire connection listeners. */
export function fireConnection(ext: WsSocketExtended): IoSocket {
  const handlers: Record<string, Array<(data?: unknown) => void>> = {};
  const disconnectFns: Array<() => void> = [];
  const adapter: IoSocket = {
    get id() {
      return ext.id;
    },
    emit(event: string, data?: unknown) {
      ext.emit(event, data);
    },
    join(roomId: string) {
      ext.join(roomId);
    },
    leave(roomId: string) {
      ext.leave(roomId);
    },
    rooms() {
      return ext.rooms();
    },
    on(event: string, fn: (data?: unknown) => void) {
      if (event === "disconnect") {
        disconnectFns.push(fn);
        return;
      }
      if (!handlers[event]) handlers[event] = [];
      handlers[event].push(fn);
    },
  };
  const adapterWithPrivate = adapter as unknown as { _handlers: Record<string, Array<(data?: unknown) => void>>; _disconnect: Array<() => void> };
  adapterWithPrivate._handlers = handlers;
  adapterWithPrivate._disconnect = disconnectFns;
  _socketAdapterByExt.set(ext, adapter);
  for (const cb of _connectionHandlers) {
    try {
      cb(adapter);
    } catch (e) {
      console.error("[uninet] io connection handler error:", e);
    }
  }
  return adapter;
}

/** For default WS handlers: dispatch client event to socket.on handlers. */
export function dispatchMessage(ext: WsSocketExtended, ev: string, d?: unknown): void {
  const adapter = _socketAdapterByExt.get(ext);
  if (!adapter) return;
  const priv = adapter as unknown as { _handlers?: Record<string, Array<(data?: unknown) => void>> };
  const fns = priv._handlers?.[ev];
  if (fns) for (const fn of fns) try { fn(d); } catch (e) { console.error("[uninet] io socket handler error:", e); }
}

/** For default WS handlers: remove adapter and call disconnect listeners. */
export function fireDisconnect(ext: WsSocketExtended): void {
  const adapter = _socketAdapterByExt.get(ext);
  _socketAdapterByExt.delete(ext);
  if (!adapter) return;
  const priv = adapter as unknown as { _disconnect?: Array<() => void> };
  const disconnectFns = priv._disconnect;
  if (disconnectFns) for (const fn of disconnectFns) try { fn(); } catch (e) { console.error("[uninet] io disconnect handler error:", e); }
}

/** Default IO path for WS when using simple io API. */
export { DEFAULT_IO_PATH };

/** The singleton io instance. Use after createServer({ ws: true }) and app.listen(). Lazy-created so HTTP-only apps don't allocate. */
export const io: IoAPI = new Proxy({} as IoAPI, {
  get(_, prop: string) {
    return (getIo() as unknown as Record<string, unknown>)[prop];
  },
});