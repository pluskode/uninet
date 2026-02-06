/**
 * Core types for the unified networking runtime.
 * One request/response abstraction across HTTP, WS upgrade, and SSE.
 */

import type { IncomingMessage, ServerResponse } from "node:http";

/** Parsed query string: string or array of strings per key */
export type QueryRecord = Record<string, string | string[] | undefined>;

/** Path params from router (e.g. /users/:id → { id: "123" }) */
export type ParamsRecord = Record<string, string>;

export interface RequestContext {
  /** HTTP method (GET, POST, etc.) */
  method: string;
  /** Full request URL (path + query) */
  url: string;
  /** Path only (no query) */
  path: string;
  /** Lowercased header map */
  headers: Record<string, string>;
  /** Parsed query string */
  query: QueryRecord;
  /** Path parameters from route pattern. Do not mutate. */
  params: ParamsRecord;
  /** Parsed body (JSON or text); set by body parser middleware or handler */
  body: unknown;
  /** Parsed cookies (set by cookieParser middleware) */
  cookies?: Record<string, string>;
  /** Normalized file URLs after upload middleware (array or object by field name) */
  files?: string[] | Record<string, string[]>;
  /** Original filenames for uploaded files (parallel to files, from multipart part.filename) */
  originalFilenames?: string[];
  /** Request/correlation ID (set by requestId middleware) */
  requestId?: string;
  /** Span context for tracing (set by spanContext / structuredLog middleware) */
  span?: { traceId: string; spanId: string };
  /** Request body as stream (use when streamBody route; same as raw, not consumed by server). */
  bodyStream?: IncomingMessage;
  /** Context from middleware (auth userId, tenant, etc.). Populate in middleware, use in handler. */
  context?: Record<string, unknown>;
  /** Raw Node.js IncomingMessage */
  raw: IncomingMessage;
}

export interface ResponseContext {
  /** Set HTTP status code. Returns this for chaining. */
  status(code: number): ResponseContext;
  /** Set a response header. Returns this for chaining. */
  setHeader(name: string, value: string | number | readonly string[]): ResponseContext;
  /** Send JSON body and end response. */
  json(data: unknown): void;
  /** Send already-serialized body (Buffer or string). Use for hot paths to avoid JSON.stringify. Optional contentType (default: application/json). */
  sendPrepared?(body: Buffer | string, contentType?: string): void;
  /** Send plain text body and end response. */
  text(data: string): void;
  /** Send redirect. Default 302. */
  redirect(url: string, code?: number): ResponseContext;
  /** Set cookie (set by cookieParser middleware). */
  cookie?(name: string, value: string, options?: CookieOptions): ResponseContext;
  /** Clear cookie. */
  clearCookie?(name: string, options?: Pick<CookieOptions, "path" | "domain">): ResponseContext;
  /** Send error response (uses error formatter). */
  error(err: unknown): void;
  /** End response without body. */
  end(): void;
  /** Stream response body (Transfer-Encoding: chunked). Accepts async iterable of string or Buffer. */
  stream(iterable: AsyncIterable<string | Buffer>): Promise<void>;
  /** Send file for download. Sets Content-Disposition attachment. */
  download?(filePath: string, filename?: string): Promise<void>;
  /** Set ETag header. Use with conditional GET middleware. */
  etag?(hash: string): ResponseContext;
  /** Span context (set by spanContext / structuredLog middleware; mirrors req.span) */
  span?: { traceId: string; spanId: string };
  /** Raw Node.js ServerResponse */
  raw: ServerResponse;
}

export interface CookieOptions {
  maxAge?: number;
  expires?: Date;
  path?: string;
  domain?: string;
  secure?: boolean;
  httpOnly?: boolean;
  sameSite?: "strict" | "lax" | "none";
  signed?: boolean;
}

export type HttpHandler = (
  req: RequestContext,
  res: ResponseContext
) => void | Promise<void>;

/** Router passed to app.prefix(prefix, fn) callback */
export interface PrefixRouter {
  get(path: string, handler: HttpHandler, options?: HttpRouteOptions): void;
  post(path: string, handler: HttpHandler, options?: HttpRouteOptions): void;
  put(path: string, handler: HttpHandler, options?: HttpRouteOptions): void;
  delete(path: string, handler: HttpHandler, options?: HttpRouteOptions): void;
  patch(path: string, handler: HttpHandler, options?: HttpRouteOptions): void;
}

/** Route-level options: stream body (no parse), or validate body/query with schema (Zod-style .parse()). */
export interface HttpRouteOptions {
  /** When true, body is not read; use req.bodyStream (same as req.raw) for streaming upload. */
  streamBody?: boolean;
  /** Validate req.body before handler; 400 on failure. Schema must have .parse(data). */
  body?: { parse(data: unknown): unknown };
  /** Validate req.query before handler; 400 on failure. Schema must have .parse(data). */
  query?: { parse(data: unknown): unknown };
}

export type Middleware = (
  req: RequestContext,
  res: ResponseContext,
  next: () => Promise<void>
) => void | Promise<void>;

/** Adapter for distributed WebSocket: publish/subscribe so multiple instances can sync broadcast/rooms (e.g. Redis). */
export interface WsAdapter {
  /** Publish message to channel (namespace path). Called after local delivery. */
  publish(channel: string, message: WsAdapterMessage): void;
  /** Subscribe to channel; handler is called for messages from other instances (do local delivery only). */
  subscribe(channel: string, handler: (message: WsAdapterMessage) => void): void | (() => void);
}

/** Message shape for adapter: broadcast or to(socketId|roomId).emit */
export interface WsAdapterMessage {
  t: "b" | "to";
  event: string;
  data?: unknown;
  options?: WsEmitOptions;
  to?: string;
  /** Serialized packet (type, data, id?, ackId?) for delivery */
  packet: WsPacket;
}

/** Socket.IO-style namespace: broadcast, to(socketId|roomId).emit, from anywhere */
export interface WsNamespace {
  /** Path this namespace is mounted at (e.g. "/chat") */
  readonly path: string;
  /** Broadcast event to all connected sockets in this namespace */
  broadcast(event: string, data?: unknown, options?: WsEmitOptions): void;
  /** Send to a particular socket (by id) or to all sockets in a room */
  to(socketIdOrRoomId: string): WsEmit;
  /** All connected socket ids in this namespace */
  socketIds(): string[];
  /** Number of connected sockets */
  count(): number;
}

/** Packet format: event id for recovery, ackId for acknowledgements */
export interface WsPacket {
  type: string;
  data?: unknown;
  id?: string;
  ackId?: string;
}

/** Chained emit: io.to(roomOrId).emit(event, data, options?) */
export interface WsEmit {
  emit(event: string, data?: unknown, options?: WsEmitOptions): void;
}

/** Emit options: volatile (don't store for recovery), ack (callback when client responds) */
export interface WsEmitOptions {
  volatile?: boolean;
  ack?: (err: Error | null, data?: unknown) => void;
}

/** Extended socket: id, join/leave rooms, emit(event, data). Same as WsSocket + io-style API */
export interface WsSocketExtended extends WsSocket {
  /** Unique socket id (use with io.to(socketId).emit()) */
  readonly id: string;
  /** Emit event to this socket only (client receives JSON { type, data }) */
  emit(event: string, data?: unknown): void;
  /** Join a room (then io.to(roomId).emit() sends to all in room) */
  join(roomId: string): void;
  /** Leave a room */
  leave(roomId: string): void;
  /** Rooms this socket is in */
  rooms(): string[];
}

/** WebSocket server handlers: open, message, close, error. Optional auth runs before upgrade; return false to reject with 401. */
export interface WsHandlers {
  /** If provided, runs before upgrade. Return false (or reject) to respond 401 and close. */
  auth?: (req: IncomingMessage) => boolean | Promise<boolean>;
  open?(ws: WsSocketExtended, req: RequestContext, io: WsNamespace): void | Promise<void>;
  message?(ws: WsSocketExtended, data: string | Buffer | ArrayBuffer, io: WsNamespace): void | Promise<void>;
  close?(ws: WsSocketExtended): void | Promise<void>;
  error?(ws: WsSocketExtended, err: Error): void | Promise<void>;
}

/** Minimal WebSocket socket interface (server-side) */
export interface WsSocket {
  send(data: string | Buffer | ArrayBuffer | Buffer[]): void;
  close(code?: number, reason?: string): void;
  on(event: string, fn: (...args: unknown[]) => void): void;
  readonly readyState: number;
}

/** SSE stream: send events to the client */
export interface SseStream {
  send(event: SseEvent): void;
  comment(data: string): void;
  close(): void;
}

export interface SseEvent {
  type?: string;
  data?: string | object;
  id?: string;
  retry?: number;
}

/** Factory called when SSE client connects. Receives stream and request. */
export type SseStreamFactory = (
  stream: SseStream,
  req: RequestContext
) => void | Promise<void>;

/** Pluggable transport: same API surface as Node HTTP server for request/listen/close. */
export interface HttpServerLike {
  on(event: "request", handler: (req: import("node:http").IncomingMessage, res: import("node:http").ServerResponse) => void): void;
  listen(port: number, host: string, callback?: () => void): void;
  close(callback?: (err?: Error) => void): void;
}

/** Factory for pluggable HTTP transport (default: Node http; alternate: uWS/Bun adapter). */
export interface Transport {
  createServer(): HttpServerLike;
}

/** Server creation options */
export interface CreateServerOptions {
  port?: number;
  host?: string;
  /** Enable WebSocket upgrade handling (optional dependency `ws`) */
  ws?: boolean;
  /** Enable SSE route registration */
  sse?: boolean;
  /** Request timeout in ms */
  timeout?: number;
  /** Optional: pass existing Node HTTP server to attach to (embedded mode) */
  server?: import("node:http").Server;
  /** Heartbeat ping interval in ms (0 = disabled) */
  pingInterval?: number;
  /** Connection state recovery: store last N event ids per socket for replay */
  recoveryBufferSize?: number;
  /** HTTP engine: "uws" (default) or "node". uWS gives higher throughput; use "node" for compatibility. */
  engine?: "node" | "uws";
  /** Enable WebSocket per-message deflate compression (default: false) */
  wsCompression?: boolean;
  /** Use HTTP/2 (Node ALPN). When true or { key, cert }, uses http2.createServer/createSecureServer. WS not supported with HTTP/2. */
  http2?: boolean | { key: string; cert: string };
  /** Pluggable transport (default: Node HTTP). Use for alternate backends (e.g. uWS). */
  transport?: Transport;
  /** Max request body size in bytes. Reject with 413 if Content-Length exceeds. Default: no limit. */
  maxBodySize?: number;
  /** Debug mode: log requests, slow request highlight. Dev only. */
  debug?: boolean;
}

/** Options for app.ws() (e.g. adapter for distributed WS). */
export interface WsRouteOptions {
  /** Adapter for multi-instance sync (e.g. createRedisAdapter(redisClient)). */
  adapter?: WsAdapter;
}

/** Router subset for listing HTTP routes. */
export interface RouterListRoutes {
  listHttpRoutes(): { method: string; path: string }[];
}

/** App instance returned by createServer() */
export interface App {
  /** Router for listing routes (e.g. contract testing). */
  getRouter?(): RouterListRoutes;
  use(middleware: Middleware): App;
  get(path: string, handler: HttpHandler, options?: HttpRouteOptions): App;
  post(path: string, handler: HttpHandler, options?: HttpRouteOptions): App;
  put(path: string, handler: HttpHandler, options?: HttpRouteOptions): App;
  delete(path: string, handler: HttpHandler, options?: HttpRouteOptions): App;
  patch(path: string, handler: HttpHandler, options?: HttpRouteOptions): App;
  /** Unified upload: HTTP POST + optional WS. Registers createUpload, POST handler, and WS at wsPath when provided. */
  upload(path: string, opts: Record<string, unknown> & { handler: HttpHandler; wsPath?: string }): App;
  /** Route group with prefix. fn receives router with get/post/put/delete/patch. */
  prefix(prefixPath: string, fn: (r: PrefixRouter) => void): App;
  /** Register WebSocket route. Options: { adapter } for distributed WS. Returns app. */
  ws(path: string, handlers: WsHandlers, options?: WsRouteOptions): App;
  /** Get WebSocket namespace by path (e.g. app.getWsNamespace("/chat")). Use in HTTP handlers to io.emit/broadcast. */
  getWsNamespace?(path: string): WsNamespace | undefined;
  sse(path: string, streamFactory: SseStreamFactory): App;
  listen(): Promise<void>;
  close(): Promise<void>;
  /** Underlying HTTP server (for embedding or getting address when port is 0); may be Node Server or pluggable HttpServerLike */
  readonly server?: import("node:http").Server | HttpServerLike;
}

/* Client types (FetchOptions, FetchResponse, CreateWebSocketOptions, UninetClient, UninetClientOptions) live in uninet-client package. */
