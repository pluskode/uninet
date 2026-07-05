import { IncomingMessage, ServerResponse } from 'node:http';

/**
 * Core types for the unified networking runtime.
 * One request/response abstraction across HTTP, WS upgrade, and SSE.
 */

/** Parsed query string: string or array of strings per key */
type QueryRecord = Record<string, string | string[] | undefined>;
/** Path params from router (e.g. /users/:id → { id: "123" }) */
type ParamsRecord = Record<string, string>;
interface RequestContext {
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
    span?: {
        traceId: string;
        spanId: string;
    };
    /** Request body as stream (use when streamBody route; same as raw, not consumed by server). */
    bodyStream?: IncomingMessage;
    /** Context from middleware (auth userId, tenant, etc.). Populate in middleware, use in handler. */
    context?: Record<string, unknown>;
    /** Current user's WebSocket socket id (set when same session has live WS; used by io.emit(req, ...)). */
    socketId?: string;
    /** Raw Node.js IncomingMessage */
    raw: IncomingMessage;
}
interface ResponseContext {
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
    span?: {
        traceId: string;
        spanId: string;
    };
    /** Raw Node.js ServerResponse */
    raw: ServerResponse;
}
interface CookieOptions {
    maxAge?: number;
    expires?: Date;
    path?: string;
    domain?: string;
    secure?: boolean;
    httpOnly?: boolean;
    sameSite?: "strict" | "lax" | "none";
    signed?: boolean;
}
type HttpHandler = (req: RequestContext, res: ResponseContext) => void | Promise<void>;
/** Router passed to app.prefix(prefix, fn) callback */
interface PrefixRouter {
    get(path: string, handler: HttpHandler, options?: HttpRouteOptions): void;
    post(path: string, handler: HttpHandler, options?: HttpRouteOptions): void;
    put(path: string, handler: HttpHandler, options?: HttpRouteOptions): void;
    delete(path: string, handler: HttpHandler, options?: HttpRouteOptions): void;
    patch(path: string, handler: HttpHandler, options?: HttpRouteOptions): void;
}
/** Route-level options: stream body (no parse), or validate body/query with schema (Zod-style .parse()). */
interface HttpRouteOptions {
    /** When true, body is not read; use req.bodyStream (same as req.raw) for streaming upload. */
    streamBody?: boolean;
    /** Validate req.body before handler; 400 on failure. Schema must have .parse(data). */
    body?: {
        parse(data: unknown): unknown;
    };
    /** Validate req.query before handler; 400 on failure. Schema must have .parse(data). */
    query?: {
        parse(data: unknown): unknown;
    };
}
type Middleware = (req: RequestContext, res: ResponseContext, next: () => Promise<void>) => void | Promise<void>;
/** Adapter for distributed WebSocket: publish/subscribe so multiple instances can sync broadcast/rooms (e.g. Redis). */
interface WsAdapter {
    /** Publish message to channel (namespace path). Called after local delivery. */
    publish(channel: string, message: WsAdapterMessage): void;
    /** Subscribe to channel; handler is called for messages from other instances (do local delivery only). */
    subscribe(channel: string, handler: (message: WsAdapterMessage) => void): void | (() => void);
}
/** Message shape for adapter: broadcast or to(socketId|roomId).emit */
interface WsAdapterMessage {
    t: "b" | "to";
    event: string;
    data?: unknown;
    options?: WsEmitOptions;
    to?: string;
    /** Serialized packet (type, data, id?, ackId?) for delivery */
    packet: WsPacket;
}
/** Socket.IO-style namespace: broadcast, to(socketId|roomId).emit, from anywhere */
interface WsNamespace {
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
interface WsPacket {
    type: string;
    data?: unknown;
    id?: string;
    ackId?: string;
}
/** Chained emit: io.to(roomOrId).emit(event, data, options?) */
interface WsEmit {
    emit(event: string, data?: unknown, options?: WsEmitOptions): void;
}
/** Emit options: volatile (don't store for recovery), ack (callback when client responds) */
interface WsEmitOptions {
    volatile?: boolean;
    ack?: (err: Error | null, data?: unknown) => void;
}
/** Extended socket: id, join/leave rooms, emit(event, data). Same as WsSocket + io-style API */
interface WsSocketExtended extends WsSocket {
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
interface WsHandlers {
    /** If provided, runs before upgrade. Return false (or reject) to respond 401 and close. */
    auth?: (req: IncomingMessage) => boolean | Promise<boolean>;
    open?(ws: WsSocketExtended, req: RequestContext, io: WsNamespace): void | Promise<void>;
    message?(ws: WsSocketExtended, data: string | Buffer | ArrayBuffer, io: WsNamespace): void | Promise<void>;
    close?(ws: WsSocketExtended): void | Promise<void>;
    error?(ws: WsSocketExtended, err: Error): void | Promise<void>;
}
/** Minimal WebSocket socket interface (server-side) */
interface WsSocket {
    send(data: string | Buffer | ArrayBuffer | Buffer[]): void;
    close(code?: number, reason?: string): void;
    on(event: string, fn: (...args: unknown[]) => void): void;
    readonly readyState: number;
}
/** SSE stream: send events to the client */
interface SseStream {
    send(event: SseEvent): void;
    comment(data: string): void;
    close(): void;
}
interface SseEvent {
    type?: string;
    data?: string | object;
    id?: string;
    retry?: number;
}
/** Factory called when SSE client connects. Receives stream and request. */
type SseStreamFactory = (stream: SseStream, req: RequestContext) => void | Promise<void>;
/** Server creation options */
interface CreateServerOptions {
    port?: number;
    host?: string;
    /** Engine to use: "uws" (default) or "node" (built-in HTTP) */
    engine?: "uws" | "node";
    /** Enable WebSocket upgrade handling (optional dependency `ws`) */
    ws?: boolean;
    /** Enable SSE route registration */
    sse?: boolean;
    /** Request timeout in ms */
    timeout?: number;
    /** Heartbeat ping interval in ms (0 = disabled) */
    pingInterval?: number;
    /** Connection state recovery: store last N event ids per socket for replay */
    recoveryBufferSize?: number;
    /** Enable WebSocket per-message deflate compression (default: false) */
    wsCompression?: boolean;
    /** Max request body size in bytes. Reject with 413 if Content-Length exceeds. Default: no limit. */
    maxBodySize?: number;
    /** Debug mode: log requests, slow request highlight. Dev only. */
    debug?: boolean;
    /** CORS middleware: true = defaults, or options (origin, credentials, etc.). Applied first. */
    cors?: boolean | Record<string, unknown>;
    /** Body parser middleware (default: true). Set false to disable. */
    bodyParser?: boolean;
    /** Cookie parser middleware (default: true). Set false to disable, or string for signed cookie secret. */
    cookieParser?: boolean | string;
    /** Access log middleware: true = defaults, or options (format, ignorePaths, stream). */
    accessLog?: boolean | Record<string, unknown>;
    /** Security headers middleware: true = defaults, or options (hsts, frameOptions, etc.). */
    securityHeaders?: boolean | Record<string, unknown>;
}
/** Options for app.ws() (e.g. adapter for distributed WS). */
interface WsRouteOptions {
    /** Adapter for multi-instance sync (e.g. createRedisAdapter(redisClient)). */
    adapter?: WsAdapter;
}
/** Router subset for listing HTTP routes. */
interface RouterListRoutes {
    listHttpRoutes(): {
        method: string;
        path: string;
    }[];
}
/** App instance returned by createServer() */
interface App {
    /** Router for listing routes (e.g. contract testing). */
    getRouter?(): RouterListRoutes;
    use(middleware: Middleware): App;
    get(path: string, handler: HttpHandler, options?: HttpRouteOptions): App;
    post(path: string, handler: HttpHandler, options?: HttpRouteOptions): App;
    put(path: string, handler: HttpHandler, options?: HttpRouteOptions): App;
    delete(path: string, handler: HttpHandler, options?: HttpRouteOptions): App;
    patch(path: string, handler: HttpHandler, options?: HttpRouteOptions): App;
    /** Unified upload: HTTP POST + optional WS. Registers createUpload, POST handler, and WS at wsPath when provided. */
    upload(path: string, opts: Record<string, unknown> & {
        handler: HttpHandler;
        wsPath?: string;
    }): App;
    /** Route group with prefix. fn receives router with get/post/put/delete/patch. */
    prefix(prefixPath: string, fn: (r: PrefixRouter) => void): App;
    /** Register WebSocket route. Options: { adapter } for distributed WS. Returns app. */
    ws(path: string, handlers: WsHandlers, options?: WsRouteOptions): App;
    /** Get WebSocket namespace by path (e.g. app.getWsNamespace("/chat")). Use in HTTP handlers to io.emit/broadcast. */
    getWsNamespace?(path: string): WsNamespace | undefined;
    sse(path: string, streamFactory: SseStreamFactory): App;
    listen(): Promise<void>;
    close(): Promise<void>;
}

/**
 * createServer: uWS-backed HTTP, WebSocket, SSE. Single engine.
 */

declare function createServer(options?: CreateServerOptions): App;

declare function createRequestContext(raw: IncomingMessage, pathOnly: string, params?: Record<string, string>, search?: string, method?: string): RequestContext;
declare function createResponseContext(raw: ServerResponse): ResponseContext;

/**
 * Linear middleware execution: no next() recursion traps.
 * Predictable order; next() advances to next middleware or route handler.
 */

declare function runMiddleware(middlewares: Middleware[], req: RequestContext, res: ResponseContext, final: () => void | Promise<void>): void | Promise<void>;

/**
 * Trie-based router: method + path, param extraction.
 * No regex; linear scan over path segments.
 */

interface HttpRoute {
    kind: "http";
    method: string;
    handler: HttpHandler;
    streamBody?: boolean;
    bodySchema?: {
        parse(data: unknown): unknown;
    };
    querySchema?: {
        parse(data: unknown): unknown;
    };
}
interface WsRoute {
    kind: "ws";
    handlers: WsHandlers;
    namespace: WsNamespace;
}
interface SseRoute {
    kind: "sse";
    streamFactory: SseStreamFactory;
}
type Route = HttpRoute | WsRoute | SseRoute;
declare class Router {
    private roots;
    private matchCache;
    private ensureMethod;
    private addToNode;
    addHttp(method: string, path: string, handler: HttpHandler, options?: HttpRouteOptions): void;
    addWs(path: string, handlers: WsHandlers, namespace: WsNamespace): void;
    addSse(path: string, streamFactory: SseStreamFactory): void;
    match(method: string, path: string): {
        route: Route;
        params: Record<string, string>;
    } | null;
    /** Match WebSocket upgrade by path only. */
    matchWs(path: string): {
        handlers: WsHandlers;
        params: Record<string, string>;
        namespace: WsNamespace;
    } | null;
    /** Walk path string directly without allocating segments array (hot path). */
    private walkPath;
    /** List all registered HTTP routes (method + path). */
    listHttpRoutes(): {
        method: string;
        path: string;
    }[];
    private collectPaths;
}

/**
 * Unified error model: typed HTTP errors, safe JSON formatting (no stack in prod).
 */
declare class HttpError extends Error {
    readonly statusCode: number;
    readonly code?: string | undefined;
    constructor(statusCode: number, message: string, code?: string | undefined);
}
declare function isHttpError(err: unknown): err is HttpError;
declare function createError(statusCode: number, message: string, code?: string): HttpError;
/** Format error for JSON response. No stack in production. */
declare function formatError(err: unknown): {
    message: string;
    statusCode: number;
    code?: string;
    stack?: string;
};

/**
 * SSE: text/event-stream stream helper.
 * Zero deps; uses Node streams.
 */

declare function createSseStream(raw: ServerResponse): SseStream;

/**
 * Socket.IO-style namespace: broadcast, to().emit() with ack/volatile, event id for recovery.
 * Optional adapter for distributed WS (Redis): publish after local delivery; subscribe → _deliverFromRemote.
 */

/** Internal methods used only by ws-server (not in public WsNamespace) */
interface WsNamespaceInternal extends WsNamespace {
    _add(socket: WsSocketExtended): void;
    _remove(socket: WsSocketExtended): void;
    _join(socketId: string, roomId: string): void;
    _leave(socketId: string, roomId: string): void;
    _getRooms(socketId: string): string[];
    _deliverAck(ackId: string, data?: unknown, err?: Error): void;
    _getEventsAfter(lastEventId: string): (WsPacket & {
        id: string;
    })[];
    _broadcastPayload(packet: WsPacket): void;
    _getSocket(id: string): WsSocketExtended | undefined;
    /** Deliver message from another instance (adapter subscriber). Local delivery only; no publish. */
    _deliverFromRemote(message: WsAdapterMessage): void;
}
declare function createWsNamespace(path: string, recoveryBufferSize?: number, adapter?: WsAdapter): WsNamespaceInternal;

/**
 * Body parser middleware: no-op when server already parses body (JSON, urlencoded, text).
 * Export for API compatibility; use for custom parsing or document that body is parsed by default.
 */

declare function bodyParser(): Middleware;

/**
 * Cookie parser middleware: parse Cookie header into req.cookies.
 * res.cookie() and res.clearCookie() for setting cookies. Optional signing.
 */

declare function cookieParser(secret?: string): Middleware;

/**
 * CORS middleware: set Access-Control-* headers. Configurable origin, methods, credentials.
 */

interface CorsOptions {
    origin?: string | string[] | ((origin: string | undefined) => string | false);
    methods?: string[];
    allowedHeaders?: string[];
    exposedHeaders?: string[];
    credentials?: boolean;
    maxAge?: number;
}
declare function cors(options?: CorsOptions): Middleware;

/**
 * Request body validator middleware — Zod-style.
 * Use with any schema that has .parse(data). Example: bodyValidator(z.object({ name: z.string() }))
 * Install zod (optional): npm i zod
 */

/** Schema with a parse method (Zod, Yup, etc.) */
interface ParseSchema$1<T = unknown> {
    parse(data: unknown): T;
}
/**
 * Validates req.body with the given schema. On success, replaces req.body with parsed value.
 * On failure, sends 400 with { message, errors } (ZodError.issues when available).
 */
declare function bodyValidator<T = unknown>(schema: ParseSchema$1<T>): Middleware;

/**
 * Query string validator middleware — Zod-style.
 * Use with any schema that has .parse(data). Example: queryValidator(z.object({ limit: z.number().max(100) }))
 */

/** Schema with a parse method (Zod, Yup, etc.) */
interface ParseSchema<T = unknown> {
    parse(data: unknown): T;
}
/**
 * Validates req.query with the given schema. On success, does not modify req.
 * On failure, sends 400 with { message, errors }.
 */
declare function queryValidator<T = unknown>(schema: ParseSchema<T>): Middleware;

/**
 * Built-in upload middleware: dependency-free, multipart parse + disk storage.
 * No multer; pure Node (Buffer + fs) for high throughput. Naming: createUpload, single/array/fields.
 */

interface UploadField {
    name: string;
    maxCount: number;
}
interface CreateUploadOptions {
    /** Filename prefix (e.g. "file" → file-1234567890.jpg) */
    prefix?: string;
    /** Directory under uploads (e.g. "avatars" → uploads/avatars) */
    directory?: string;
    /** When true, serve uploaded files at GET /uploads/:dir/:file */
    serveStatic?: boolean;
    /** Max file size in bytes (default 5MB) */
    sizeLimit?: number;
    /** Field name for single/array upload */
    fieldName?: string;
    /** Allow multiple files on same field */
    multiple?: boolean;
    /** Max files when multiple (default 3) */
    maxCount?: number;
    /** Allowed MIME patterns: "image" | "pdf" | "doc" | "video" */
    allowedTypes?: string[];
    /** Multi-field config: [{ name, maxCount }] */
    fields?: UploadField[] | null;
    /** Base dir for uploads (default process.cwd()) */
    baseDir?: string;
}
declare function createUpload(options?: CreateUploadOptions): Middleware;

/**
 * WS file upload: receive file chunks over WebSocket (prefer WS, fallback HTTP).
 * Client sends: file:start { filename, mimetype }, file:chunk { data: base64 }, file:end {}.
 * Pure Node; no extra deps.
 */

interface WsFileUploadOptions {
    directory?: string;
    prefix?: string;
    sizeLimit?: number;
    baseDir?: string;
}
declare function createWsFileReceiver(options?: WsFileUploadOptions): (ws: WsSocketExtended, packet: {
    type?: string;
    filename?: string;
    mimetype?: string;
    data?: string;
}) => void;

/**
 * Rate limiting middleware: limit requests per key (e.g. IP) per time window.
 * In-memory store; use Redis adapter for multi-instance.
 */

interface RateLimitPathConfig {
    windowMs?: number;
    max: number;
}
interface RateLimitOptions {
    /** Time window in ms (e.g. 60_000 = 1 min) */
    windowMs?: number;
    /** Max requests per window per key (used when paths not set) */
    max?: number;
    /** Per-path limits; paths without entry use default */
    paths?: Record<string, RateLimitPathConfig>;
    /** Default config when using paths (required if paths set) */
    default?: RateLimitPathConfig & {
        windowMs: number;
    };
    /** Key function (default: IP or X-Forwarded-For) */
    key?: (req: {
        headers: Record<string, string>;
        path: string;
        raw: {
            socket?: {
                remoteAddress?: string;
            };
        };
    }) => string;
    /** Paths to skip rate limiting (e.g. /chat/poll, /health) */
    ignorePaths?: string[];
}
declare function rateLimit(options: RateLimitOptions): Middleware;

/**
 * Access log middleware: log method, path, status, duration (morgan-style).
 */

interface AccessLogOptions {
    /** 'short' = method path status duration; 'combined' = + date, referrer, user-agent */
    format?: "short" | "combined";
    /** Write stream (default: process.stdout) */
    stream?: {
        write: (s: string) => void;
    };
    /** Paths to skip logging (e.g. high-frequency poll endpoints) */
    ignorePaths?: string[];
}
declare function accessLog(options?: AccessLogOptions): Middleware;

/**
 * Security headers middleware (Helmet-style): X-Content-Type-Options, X-Frame-Options, etc.
 */

interface SecurityHeadersOptions {
    /** Enable Strict-Transport-Security (only use over HTTPS) */
    hsts?: boolean;
    /** HSTS max-age in seconds (default: 31536000 = 1 year) */
    hstsMaxAge?: number;
    /** X-Content-Type-Options (default: 'nosniff') */
    noSniff?: boolean;
    /** X-Frame-Options (default: 'DENY'); set to 'SAMEORIGIN' if needed */
    frameOptions?: string | false;
    /** X-XSS-Protection (legacy; default: '0' to disable) */
    xssFilter?: boolean;
}
declare function securityHeaders(options?: SecurityHeadersOptions): Middleware;

/**
 * Request ID middleware: add X-Request-Id to request and response (for tracing).
 * Uses client-provided header if present, otherwise generates (crypto.randomUUID).
 */

interface RequestIdOptions {
    /** Header name (default: 'X-Request-Id') */
    headerName?: string;
    /** Generator (default: crypto.randomUUID) */
    generator?: () => string;
}
declare function requestId(options?: RequestIdOptions): Middleware;

/**
 * Health check handler: returns 200 if ready, 503 if not. For Kubernetes / load balancers.
 */

interface HealthOptions {
    /** Async function: return true if app is ready to serve (e.g. DB connected) */
    ready?: () => boolean | Promise<boolean>;
    /** Optional: custom path for readiness (default: only status) */
    live?: () => boolean | Promise<boolean>;
    /** Multiple checks: { db, redis, ... }. 200 if all ok, 503 with status per check if partial. */
    checks?: Record<string, () => boolean | Promise<boolean>>;
    /** Timeout per check in ms (default: 5000) */
    timeout?: number;
}
/**
 * Returns an HTTP handler for GET /health. Calls ready() or checks; 200 if all ok, 503 otherwise.
 */
declare function health(options?: HealthOptions): HttpHandler;

/**
 * Graceful shutdown helper: listen for signals (SIGTERM, SIGINT) and call app.close().
 */

interface GracefulShutdownOptions {
    /** Signals to listen for (default: ['SIGTERM', 'SIGINT']) */
    signals?: NodeJS.Signals[];
    /** Optional callback after close (e.g. process.exit(0)) */
    onClosed?: () => void;
    /** Max ms to wait for connections to drain. Default: no limit (Node close waits until all done). */
    drainTimeout?: number;
}
/**
 * Registers signal handlers that call app.close(). Call once after app.listen().
 */
declare function gracefulShutdown(app: App, options?: GracefulShutdownOptions): () => void;

/**
 * Static file serving middleware: serve files from a directory under a route prefix.
 * Safe path (no directory traversal); optional etag.
 */

interface StaticFilesOptions {
    /** Route prefix (e.g. '/public') — only GET requests under this path are served */
    routePrefix: string;
    /** Directory on disk (e.g. path.join(__dirname, 'public')) */
    directory: string;
    /** Send etag header (default: true) */
    etag?: boolean;
    /** SPA mode: when file not found, serve index.html (client-side routing) */
    spa?: boolean;
}
declare function createStatic(options: StaticFilesOptions): Middleware;

/**
 * Compression middleware: gzip response body when Accept-Encoding: gzip and size > threshold.
 * Installs a cooperative transform hook on the response context (works on both
 * uWS and Node engines); does not rely on res.raw.end existing.
 */

interface CompressOptions {
    /** Minimum body size in bytes to compress (default: 1024) */
    threshold?: number;
}
declare function compress(options?: CompressOptions): Middleware;

/**
 * Sticky session helper: return a key from the request for load balancer affinity.
 * Use with LB sticky session (e.g. by cookie or header) so the same client hits the same instance for WebSocket.
 */

/**
 * Returns a value suitable for load balancer sticky session (e.g. cookie or header).
 * Default header: x-session-id. Use this key when configuring your LB so the same client is routed to the same instance.
 */
declare function getStickyKey(req: RequestContext, headerName?: string): string | undefined;

/**
 * Structured logging (span context): traceId/spanId per request, JSON log on finish.
 * Optional OpenTelemetry-style; no mandatory vendor. Use req.span / res.span in handlers.
 */

interface StructuredLogOptions {
    /** Use incoming X-Trace-Id header if present; otherwise generate */
    useTraceIdHeader?: boolean;
    /** Header name for trace ID (default: x-trace-id) */
    traceIdHeader?: string;
    /** Inject trace/span IDs into response headers for downstream */
    injectResponseHeaders?: boolean;
    /** Response header names (default: X-Trace-Id, X-Span-Id) */
    responseTraceHeader?: string;
    responseSpanHeader?: string;
    /** Log shape. Default: { traceId, spanId, method, path, statusCode, durationMs } */
    log?(payload: StructuredLogPayload): void;
    /** Stream to write JSON lines (default: process.stdout) */
    stream?: {
        write: (s: string) => void;
    };
}
interface StructuredLogPayload {
    traceId: string;
    spanId: string;
    method: string;
    path: string;
    statusCode: number;
    durationMs: number;
}
declare function structuredLog(options?: StructuredLogOptions): Middleware;

/**
 * Test client placeholder. uninet uses uWS only; for integration tests, hit the listening server over HTTP.
 */

interface TestClient {
    get(path: string): TestRequest;
    post(path: string): TestRequest;
    put(path: string): TestRequest;
    patch(path: string): TestRequest;
    delete(path: string): TestRequest;
}
interface TestRequest {
    set(field: string, value: string): TestRequest;
    send(body: unknown): TestRequest;
    expect(status: number): TestRequest;
    then<T>(onFulfilled: (res: {
        status: number;
        body: unknown;
    }) => T | Promise<T>): Promise<T>;
}
/** uninet uses uWS only; no in-process Node server. Use HTTP requests to the listening server for integration tests. */
declare function createTestClient(_app: App): Promise<TestClient>;

/**
 * Stream request body to file — for large uploads without buffering in memory.
 * Use with streamBody: true route option.
 */

/**
 * Pipe request body stream to a file. Use with app.post("/upload", handler, { streamBody: true }).
 * @param stream - req.bodyStream or req.raw (IncomingMessage)
 * @param filePath - Destination file path
 */
declare function streamToFile(stream: IncomingMessage | NodeJS.ReadableStream, filePath: string): Promise<void>;

/**
 * Logout handler: clear auth cookies and send 204. Use with app.post("/auth/logout", createLogoutHandler([...])).
 * Does not require cookieParser; sets Set-Cookie with Max-Age=0 to clear cookies.
 */

interface CreateLogoutHandlerOptions {
    /** Cookie names to clear (e.g. ["session", "token"]) */
    cookieNames?: string[];
    /** Path used when clearing cookies (default: "/") */
    path?: string;
    /** Domain used when clearing cookies (optional) */
    domain?: string;
}
/**
 * Returns an HTTP handler that clears the given cookies and sends 204 No Content.
 * Works with or without cookieParser. Use after cookieParser if you also want res.clearCookie() available elsewhere.
 *
 * @example
 * app.use(cookieParser());
 * app.post("/auth/logout", createLogoutHandler(["session", "token"]));
 *
 * // Or with options:
 * app.post("/auth/logout", createLogoutHandler({ cookieNames: ["session"], path: "/" }));
 */
declare function createLogoutHandler(cookieNamesOrOptions?: string[] | CreateLogoutHandlerOptions): HttpHandler;

/**
 * Socket.IO-style simple `io` API: single default namespace, use anywhere.
 * No app.ws() needed when using default io; io.on("connection", ...), io.emit(req, ...), io.broadcast(...).
 */

declare const DEFAULT_IO_PATH = "/";
/** Request-like with optional socketId (for io.emit(req, event, data)) */
interface ReqWithSocketId {
    socketId?: string;
}
/** Socket adapter passed to io.on("connection", (socket) => ...). Client events via socket.on("event", fn). */
interface IoSocket {
    readonly id: string;
    emit(event: string, data?: unknown): void;
    join(roomId: string): void;
    leave(roomId: string): void;
    rooms(): string[];
    on(event: string, fn: (data?: unknown) => void): void;
}
/** Io API: emit(req), broadcast, to(), has, join, leave, rooms, socketIds, count, on("connection"). */
interface IoAPI {
    emit(req: ReqWithSocketId, event: string, data?: unknown): void;
    broadcast(event: string, data?: unknown, options?: WsEmitOptions): void;
    broadcastExcept(reqOrSocketId: ReqWithSocketId | string, event: string, data?: unknown): void;
    to(socketIdOrRoomId: string | string[]): {
        emit(event: string, data?: unknown, options?: WsEmitOptions): void;
    };
    has(socketId: string): boolean;
    join(socketId: string, roomId: string): void;
    leave(socketId: string, roomId: string): void;
    rooms(socketId: string): string[];
    socketIds(): string[];
    count(): number;
    on(event: "connection", cb: (socket: IoSocket) => void): void;
}
/** Set by createServer when ws: true. Do not call from app code. */
declare function setDefaultNamespace(ns: WsNamespaceInternal | null): void;
/** For default WS handlers: create socket adapter and fire connection listeners. */
declare function fireConnection(ext: WsSocketExtended): IoSocket;
/** For default WS handlers: dispatch client event to socket.on handlers. */
declare function dispatchMessage(ext: WsSocketExtended, ev: string, d?: unknown): void;
/** For default WS handlers: remove adapter and call disconnect listeners. */
declare function fireDisconnect(ext: WsSocketExtended): void;

/** The singleton io instance. Use after createServer({ ws: true }) and app.listen(). Lazy-created so HTTP-only apps don't allocate. */
declare const io: IoAPI;

export { type AccessLogOptions, type App, type CompressOptions, type CookieOptions, type CorsOptions, type CreateLogoutHandlerOptions, type CreateServerOptions, type CreateUploadOptions, DEFAULT_IO_PATH, type GracefulShutdownOptions, type HealthOptions, HttpError, type HttpHandler, type HttpRouteOptions, type IoAPI, type IoSocket, type Middleware, type ParamsRecord, type ParseSchema$1 as ParseSchema, type PrefixRouter, type QueryRecord, type RateLimitOptions, type RateLimitPathConfig, type ReqWithSocketId, type RequestContext, type RequestIdOptions, type ResponseContext, Router, type RouterListRoutes, type SecurityHeadersOptions, type SseEvent, type SseStream, type SseStreamFactory, type StaticFilesOptions, type StructuredLogOptions, type StructuredLogPayload, type UploadField, type WsAdapter, type WsAdapterMessage, type WsEmit, type WsEmitOptions, type WsHandlers, type WsNamespace, type WsPacket, type WsRouteOptions, type WsSocket, type WsSocketExtended, accessLog, bodyParser, bodyValidator, compress, cookieParser, cors, createError, createLogoutHandler, createRequestContext, createResponseContext, createServer, createSseStream, createStatic, createTestClient, createUpload, createWsFileReceiver, createWsNamespace, dispatchMessage, fireConnection, fireDisconnect, formatError, getStickyKey, gracefulShutdown, health, io, isHttpError, queryValidator, rateLimit, requestId, runMiddleware, securityHeaders, setDefaultNamespace, streamToFile, structuredLog };
