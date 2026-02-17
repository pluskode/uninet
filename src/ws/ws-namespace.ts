/**
 * Socket.IO-style namespace: broadcast, to().emit() with ack/volatile, event id for recovery.
 * Optional adapter for distributed WS (Redis): publish after local delivery; subscribe → _deliverFromRemote.
 */

import type { WsNamespace, WsEmit, WsSocketExtended, WsEmitOptions, WsPacket, WsAdapter, WsAdapterMessage } from "../types.js";

let eventIdCounter = 0;
function nextEventId(): string {
  return `e${Date.now()}-${++eventIdCounter}`;
}

let ackIdCounter = 0;
function nextAckId(): string {
  return `a${++ackIdCounter}`;
}

function buildPacket(event: string, data?: unknown, options?: WsEmitOptions): WsPacket & { id?: string; ackId?: string } {
  const p: WsPacket & { id?: string; ackId?: string } = { type: event, data };
  if (!options?.volatile) p.id = nextEventId();
  if (options?.ack) p.ackId = nextAckId();
  return p;
}

/** Internal methods used only by ws-server (not in public WsNamespace) */
export interface WsNamespaceInternal extends WsNamespace {
  _add(socket: WsSocketExtended): void;
  _remove(socket: WsSocketExtended): void;
  _join(socketId: string, roomId: string): void;
  _leave(socketId: string, roomId: string): void;
  _getRooms(socketId: string): string[];
  _deliverAck(ackId: string, data?: unknown, err?: Error): void;
  _getEventsAfter(lastEventId: string): (WsPacket & { id: string })[];
  _broadcastPayload(packet: WsPacket): void;
  _getSocket(id: string): WsSocketExtended | undefined;
  /** Deliver message from another instance (adapter subscriber). Local delivery only; no publish. */
  _deliverFromRemote(message: WsAdapterMessage): void;
}

export function createWsNamespace(path: string, recoveryBufferSize = 100, adapter?: WsAdapter): WsNamespaceInternal {
  const sockets = new Map<string, WsSocketExtended>();
  const rooms = new Map<string, Set<string>>(); // roomId -> Set<socketId>
  const socketRooms = new Map<string, Set<string>>(); // socketId -> Set<roomId>
  const pendingAcks = new Map<string, (err: Error | null, data?: unknown) => void>();
  const eventBuffer: (WsPacket & { id: string })[] = [];
  const maxBuffer = Math.max(0, recoveryBufferSize);

  function addToBuffer(p: WsPacket & { id?: string }) {
    if (!p.id || maxBuffer === 0) return;
    eventBuffer.push(p as WsPacket & { id: string });
    if (eventBuffer.length > maxBuffer) eventBuffer.shift();
  }

  function sendPacket(socket: WsSocketExtended, p: WsPacket & { id?: string; ackId?: string }, ack?: (err: Error | null, data?: unknown) => void) {
    if (p.ackId && ack) pendingAcks.set(p.ackId, ack);
    try {
      socket.send(JSON.stringify(p));
    } catch {
      if (p.ackId) pendingAcks.delete(p.ackId);
    }
  }

  function deliverPayload(packet: WsPacket, toSocketIdOrRoom?: string) {
    const payload = JSON.stringify(packet);
    if (toSocketIdOrRoom) {
      const socket = sockets.get(toSocketIdOrRoom);
      if (socket) {
        try {
          socket.send(payload);
        } catch {
          /* ignore */
        }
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
        // ignore
      }
    }
  }

  const ns: WsNamespaceInternal = {
    path,
    broadcast(event: string, data?: unknown, options?: WsEmitOptions) {
      const p = buildPacket(event, data, options);
      addToBuffer(p);
      deliverPayload(p);
      if (adapter) adapter.publish(path, { t: "b", event, data, options, packet: p });
    },
    to(socketIdOrRoomId: string): WsEmit {
      return {
        emit(event: string, data?: unknown, options?: WsEmitOptions) {
          const p = buildPacket(event, data, options);
          addToBuffer(p);
          const payload = JSON.stringify(p);
          const socket = sockets.get(socketIdOrRoomId);
          if (socket) {
            if (options?.ack) {
              sendPacket(socket, p, options.ack);
            } else {
              try {
                socket.send(payload);
              } catch {
                /* ignore */
              }
            }
          } else {
            const roomSocketIds = rooms.get(socketIdOrRoomId);
            if (roomSocketIds) {
              if (options?.ack) {
                for (const id of roomSocketIds) {
                  const s = sockets.get(id);
                  if (s) sendPacket(s, p, options.ack);
                }
              } else {
                for (const id of roomSocketIds) {
                  const s = sockets.get(id);
                  if (s) {
                    try {
                      s.send(payload);
                    } catch {
                      /* ignore */
                    }
                  }
                }
              }
            }
          }
          if (adapter) adapter.publish(path, { t: "to", event, data, options, to: socketIdOrRoomId, packet: p });
        },
      };
    },
    socketIds() {
      return Array.from(sockets.keys());
    },
    count() {
      return sockets.size;
    },
    _add(socket: WsSocketExtended) {
      sockets.set(socket.id, socket);
    },
    _remove(socket: WsSocketExtended) {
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
    _join(socketId: string, roomId: string) {
      if (!rooms.has(roomId)) rooms.set(roomId, new Set());
      rooms.get(roomId)!.add(socketId);
      if (!socketRooms.has(socketId)) socketRooms.set(socketId, new Set());
      socketRooms.get(socketId)!.add(roomId);
    },
    _leave(socketId: string, roomId: string) {
      const set = rooms.get(roomId);
      if (set) {
        set.delete(socketId);
        if (set.size === 0) rooms.delete(roomId);
      }
      socketRooms.get(socketId)?.delete(roomId);
    },
    _getRooms(socketId: string) {
      return Array.from(socketRooms.get(socketId) ?? []);
    },
    _deliverAck(ackId: string, data?: unknown, err?: Error) {
      const cb = pendingAcks.get(ackId);
      if (cb) {
        pendingAcks.delete(ackId);
        cb(err ?? null, data);
      }
    },
    _getEventsAfter(lastEventId: string) {
      const idx = eventBuffer.findIndex((e) => e.id === lastEventId);
      if (idx === -1) return eventBuffer.slice();
      return eventBuffer.slice(idx + 1);
    },
    _broadcastPayload(packet: WsPacket) {
      deliverPayload(packet);
    },
    _getSocket(id: string) {
      return sockets.get(id);
    },
    _deliverFromRemote(message: WsAdapterMessage) {
      const { packet, to: toId } = message;
      if (message.t === "to" && toId) deliverPayload(packet, toId);
      else deliverPayload(packet);
    },
  };

  if (adapter) {
    const unsub = adapter.subscribe(path, (msg) => ns._deliverFromRemote(msg));
    if (typeof unsub === "function") {
      const origRemove = ns._remove.bind(ns);
      ns._remove = (socket) => {
        origRemove(socket);
        // Optionally unsubscribe when last socket leaves (not required for Redis)
      };
    }
  }
  return ns;
}
