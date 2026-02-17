/**
 * WebSocket server: optional adapter using 'ws' when ws: true.
 * Socket.IO-style: namespace (io), broadcast, to(socketId|room).emit(), socket.join/leave.
 * Handles __rpc (socket-first API) when handleRpc is provided.
 */

import type { IncomingMessage } from "node:http";
import type { WsHandlers, WsSocket, WsSocketExtended } from "../types.js";
import { createRequestContext } from "../core/context.js";
import { createWsNamespace, type WsNamespaceInternal } from "./ws-namespace.js";
import type { RpcPayload, RpcResult } from "./ws-rpc.js";

interface WebSocketLike {
  on(event: string, fn: (...args: unknown[]) => void): void;
  send(data: string | Buffer | ArrayBuffer | Buffer[]): void;
  close(code?: number, reason?: string): void;
  readyState: number;
}

let wsModule: typeof import("ws") | null = null;

async function loadWs(): Promise<typeof import("ws")> {
  if (wsModule) return wsModule;
  try {
    wsModule = await import("ws");
    return wsModule;
  } catch {
    throw new Error("uninet: WebSocket server requires optional dependency 'ws'. Install with: npm install ws");
  }
}

function createSocketId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;
}

const PING = "\u0001ping";
const PONG = "\u0001pong";

function serializeEvent(event: string, data?: unknown): string {
  return JSON.stringify({ type: event, data });
}

export type HandleRpc = (payload: RpcPayload) => Promise<RpcResult>;

export async function createWsServer(
  server: import("node:http").Server,
  pathMatch: (path: string) => {
    handlers: WsHandlers;
    params: Record<string, string>;
    namespace: import("../types.js").WsNamespace;
  } | null,
  options?: {
    pingInterval?: number;
    perMessageDeflate?: boolean;
    /** When set, __rpc messages are handled (socket-first API); response sent as __rpc_response */
    handleRpc?: HandleRpc;
  }
): Promise<void> {
  const pingInterval = options?.pingInterval ?? 0;
  const perMessageDeflate = options?.perMessageDeflate ?? false;
  const handleRpc = options?.handleRpc;
  const ws = await loadWs();
  const { WebSocketServer } = ws as {
    WebSocketServer: new (o: object) => {
      handleUpgrade(req: IncomingMessage, socket: import("node:stream").Duplex, head: Buffer, cb: (ws: WebSocketLike) => void): void;
    };
  };
  const wss = new WebSocketServer({ noServer: true, perMessageDeflate });

  server.on("upgrade", async (request: IncomingMessage, socket: import("node:stream").Duplex, head: Buffer) => {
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
    const ns = namespace as WsNamespaceInternal;
    wss.handleUpgrade(request, socket, head, (rawWs) => {
      const id = createSocketId();
      const base: WsSocket = {
        send(data: string | Buffer | ArrayBuffer | Buffer[]) {
          rawWs.send(data);
        },
        close(code?: number, reason?: string) {
          rawWs.close(code, reason);
        },
        on(event: string, fn: (...args: unknown[]) => void) {
          rawWs.on(event as "message" | "close" | "error", fn as () => void);
        },
        get readyState() {
          return rawWs.readyState;
        },
      };
      const extended: WsSocketExtended = {
        ...base,
        id,
        emit(event: string, data?: unknown) {
          rawWs.send(serializeEvent(event, data));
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
      ns._add(extended);

      let pingTimer: ReturnType<typeof setInterval> | null = null;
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

      rawWs.on("message", (data: unknown) => {
        const raw = Buffer.isBuffer(data) ? data : typeof data === "string" ? data : Buffer.from(data as ArrayBuffer);
        const str = raw.toString();
        if (str === PONG) {
          pongReceived = true;
          return;
        }
        try {
          const p = JSON.parse(str) as {
            type?: string;
            ackId?: string;
            data?: unknown;
            lastEventId?: string;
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
            ns._deliverAck(p.ackId!, p.data);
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
                try {
                  rawWs.send(
                    JSON.stringify({
                      type: "__rpc_response",
                      requestId: payload.requestId,
                      status: result.status,
                      headers: result.headers,
                      body: result.body,
                    })
                  );
                } catch {
                  // socket may be closed
                }
              })
              .catch((err) => {
                try {
                  rawWs.send(
                    JSON.stringify({
                      type: "__rpc_response",
                      requestId: payload.requestId,
                      status: 500,
                      body: { message: err instanceof Error ? err.message : "Internal Server Error", statusCode: 500 },
                    })
                  );
                } catch {
                  // ignore
                }
              });
            return;
          }
        } catch {
          // not JSON
        }
        const h = handlers.message;
        if (h) {
          Promise.resolve(h(extended, raw, namespace)).catch((err: unknown) => {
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
      rawWs.on("error", (err: unknown) => {
        handlers.error?.(extended, err instanceof Error ? err : new Error(String(err)));
      });
      const reqCtx = createRequestContext(request, pathOnly, params);
      handlers.open?.(extended, reqCtx, namespace);
    });
  });
}

export { createWsNamespace };
