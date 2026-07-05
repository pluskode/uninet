# uninet

**HTTP, WebSocket, and SSE server for Node.js.** Server only; no client code. Use **uninet-client** for the client (separate package, no dependency between them).

## Packages

| Package | Purpose |
|--------|---------|
| **uninet** (this) | Server only: createServer, HTTP, WS, SSE, middleware, upload, CORS, cookies, body validator. |
| **uninet-client** | Client only: fetch, createWebSocket, createUninetClient. No dependency on uninet. |

```bash
npm install uninet          # server
npm install uninet-client   # client (in app or another repo)
```

## Positioning

- **Simpler than Express** — no view engine, one middleware model.
- **Faster than Express** — trie router, linear middleware, minimal allocations.
- **Lighter than Socket.IO** — optional `ws` only when you enable WebSocket.
- **Server + client split** — uninet (server) and uninet-client (client) are separate packages with no dependency.

**Comparison & benchmarks:** [COMPARISON.md](COMPARISON.md) — SDK/client compatibility (Socket.IO–style), features vs Express/Socket.IO/Fastify/Hono, performance & throughput.

**Platform support:** Server = Node.js (Windows, macOS, Linux). Client = **Android, iOS, Windows, macOS, Linux** — browser, Node, or React Native / JS runtimes (same API; see [COMPARISON.md#11-platform-support](COMPARISON.md#11-platform-support)).

**Docs & examples:**
- [Features-example.md](Features-example.md) — har feature ke production-ready examples (min 2 per feature).
- [webscokets-example.md](webscokets-example.md) — WebSocket: simple `io` API + app.ws() custom path.

## Install

```bash
npm install uninet
```

Optional dependencies:

- **WebSocket server** (`ws: true`): `npm install ws` (lazy-loaded on demand)
- **Zod validation**: `npm install zod` (for route-level query/body schema validations)

### Server Engines

`uninet` supports two high-performance execution engines, customizable via configuration:

1. **`uws`** (Default): Powered by bundled native **µWebSockets.js** binaries (`src/uws-core` supporting Windows, macOS, Linux on Node 20/22/24/25). Highly optimized for maximum request throughput and low memory footprint.
2. **`node`**: Uses native Node.js `http` and `ws` servers. Excellent for serverless, containerized, or environments with restricted binary executions.

## API

### Server

```ts
import { createServer, bodyParser, cookieParser, cors } from "uninet";

const app = createServer({
  port: 3000,
  host: "0.0.0.0",
  engine: "uws",          // "uws" (default) or "node"
  ws: true,
  sse: true,
  timeout: 30_000,
  pingInterval: 25_000,   // heartbeat (ms); 0 = disabled
  recoveryBufferSize: 100, // events stored for reconnection recovery
});

app.use(cors({ origin: "*", credentials: true }));
app.use(cookieParser("optional-secret")); // req.cookies, res.cookie(), res.clearCookie()
app.use(bodyParser()); // body already parsed (JSON, urlencoded, text)
app.use(async (req, res, next) => {
  console.log(req.method, req.path);
  await next();
});

app.get("/users", (req, res) => {
  res.json({ users: [] });
});

app.post("/users", (req, res) => {
  const body = req.body as { name: string };
  res.status(201).json({ id: "1", ...body });
});

app.ws("/chat", {
  open(ws, req, io) {
    ws.emit("welcome", { id: ws.id });
    ws.join("lobby");
  },
  message(ws, data, io) {
    io.broadcast("message", { text: data.toString(), from: ws.id });
  },
  close(ws) {},
  error(ws, err) {},
});
// From any HTTP controller: broadcast / send to particular socket or room
const io = app.getWsNamespace?.("/chat");
io?.broadcast("event", payload);
io?.to(socketId).emit("dm", payload);
io?.to(roomId).emit("room", payload);

app.sse("/events", (stream, req) => {
  stream.send({ type: "ping" });
});

await app.listen();
// await app.close();
```

### HTTP handler

- **RequestContext**: `method`, `url`, `path`, `headers`, `query`, `params`, `body`, `cookies` (with cookieParser), `raw` (IncomingMessage).
- **ResponseContext**: `status(code)`, `setHeader(name, value)`, `json(data)`, `sendPrepared(body, contentType?)`, `text(data)`, `redirect(url)`, `cookie(name, value, options?)`, `clearCookie(name)`, `error(err)`, `end()`. For hot paths, prefer `res.sendPrepared(Buffer.from('{"ok":1}', "utf8"))` to skip `JSON.stringify` and avoid extra allocations.

### Middleware

```ts
(req: RequestContext, res: ResponseContext, next: () => Promise<void>) => void | Promise<void>
```

Linear execution; call `next()` to continue.

### Body & Query validator (Zod-style)

Validate `req.body` and `req.query` with Zod (or any schema having a `.parse(data)` method).

#### Option A: Route Options Schema Validation (Recommended)
You can declare schemas directly inside the route options. `uninet` automatically parses, validates, and coerces data types (e.g., converting string query limits to numbers) and assigns them back to the request context:

```ts
import { createServer } from "uninet";
import { z } from "zod";

const querySchema = z.object({
  category: z.string().optional(),
  limit: z.preprocess((val) => parseInt(val || "5", 10), z.number().int().positive().default(5)).optional(),
});

const app = createServer({ port: 3000 });

app.get("/api/items", (req, res) => {
  const limit = req.query.limit; // coerced to a number automatically
  res.json({ limit });
}, { query: querySchema });
```

#### Option B: Inline Body Validator Middleware
```ts
import { createServer, bodyParser, bodyValidator } from "uninet";
import { z } from "zod";

const app = createServer({ port: 3000 });
app.use(bodyParser());

const createUserSchema = z.object({ name: z.string().min(1), email: z.string().email() });
app.post("/users", (req, res) => {
  bodyValidator(createUserSchema)(req, res, () => {
    const body = req.body; // typed & validated
    res.status(201).json({ id: "1", ...body });
  });
});
```

On validation failure, `uninet` returns a `400 Bad Request` HTTP status code containing:
```json
{
  "message": "Validation failed",
  "errors": [...]
}
```

### Middleware order (recommended)

```
cors → bodyParser → createUpload → auth → rateLimit → accessLog → securityHeaders → routes
```

### Add-ons (middleware & helpers)

- **rateLimit** — Limit requests per key (IP or custom) per window: `app.use(rateLimit({ windowMs: 60_000, max: 100 }))`. Use `ignorePaths: ["/chat/poll"]` to skip high-frequency paths.
- **accessLog** — Log method, path, status, duration: `app.use(accessLog({ format: "short", ignorePaths: ["/chat/poll"] }))`.
- **securityHeaders** — Set `X-Content-Type-Options`, `X-Frame-Options`, optional HSTS: `app.use(securityHeaders({ hsts: false }))`.
- **requestId** — Add `X-Request-Id` to request/response (or use client-provided): `app.use(requestId())`. Sets `req.requestId`.
- **structuredLog** — Span context per request: `req.span` / `res.span` with `traceId` and `spanId`; JSON log on finish: `app.use(structuredLog({ injectResponseHeaders: true }))`. Optional X-Trace-Id header propagation.
- **health** — Health check handler for K8s/LB: `app.get("/health", health({ ready: () => db.isConnected() }))`. Returns 200/503.
- **gracefulShutdown** — Listen for SIGTERM/SIGINT and call `app.close()`: `gracefulShutdown(app, { onClosed: () => process.exit(0) })`.
- **createStatic** — Static file serving: `app.use(createStatic({ routePrefix: '/public', directory: path.join(__dirname, 'public'), etag: true, spa: true }))`. Use `spa: true` for SPA fallback (serve index.html when file not found).
- **res.download(filePath, filename?)** — Send file as attachment.
- **req.context** — Use `req.context = { userId }` in middleware; pass data to handlers.
- **compress** — Gzip response body when `Accept-Encoding: gzip` and size > threshold: `app.use(compress({ threshold: 1024 }))`.
- **WS auth** — Reject WebSocket upgrade with 401 if auth fails: `app.ws('/chat', { auth: (req) => validateToken(req), open(...), message(...) })`.
- **wsCompression** — Enable WebSocket per-message deflate: `createServer({ ws: true, wsCompression: true })`.
- **getStickyKey** — Sticky session key for load balancers: `getStickyKey(req, 'x-session-id')`; use with LB so same client hits same instance for WS.
- **Streaming response** — `res.stream(async function* () { yield chunk; })` (Transfer-Encoding: chunked).
- **Request stream** — Use `streamBody: true` in route options so body is not read; use `req.bodyStream` (same as `req.raw`) for streaming uploads: `app.post('/upload', handler, { streamBody: true })`.
- **Schema at route** — Validate body/query before handler: `app.post('/users', handler, { body: userSchema, query: paginationSchema })`. 400 with structured errors on failure.
- **SSE middleware** — Global `app.use()` middlewares run before SSE handlers; auth, rate limit, requestId, etc. apply to SSE routes. After middleware, the SSE stream is created and passed to the handler.

### HTTP client (uninet-client)

Use **uninet-client** for fetch (axios-like):

```ts
import { fetch } from "uninet-client";

const res = await fetch("https://api.example.com", {
  method: "POST",
  json: { hello: "world" },
  timeout: 5000,
});
const data = await res.json();
```

Supports: `method`, `headers`, `body`, `json`, `timeout`, `signal` (AbortSignal).

### Socket.IO-style WebSocket (io, broadcast, rooms)

- **`io`** (WsNamespace): passed to `open(ws, req, io)` and `message(ws, data, io)`. Use from anywhere via **`app.getWsNamespace(path)`** (e.g. in HTTP controllers).
- **`io.broadcast(event, data)`** — send to all connected sockets in this path.
- **`io.to(socketId).emit(event, data)`** — send to one socket (by `ws.id`).
- **`io.to(roomId).emit(event, data)`** — send to all sockets in a room.
- **`ws.id`** — unique socket id.
- **`ws.emit(event, data)`** — send to this socket only (client receives JSON `{ type, data }`).
- **`ws.join(roomId)`** / **`ws.leave(roomId)`** / **`ws.rooms()`** — room membership.
- **Acknowledgements**: `io.to(id).emit("event", data, { ack: (err, data) => {} })` — callback when client sends `_ack`.
- **Volatile**: `io.broadcast("event", data, { volatile: true })` — not stored for reconnection recovery.
- **Connection state recovery**: server stores last N events per namespace; client sends `lastEventId` on reconnect and receives missed events.
- **Heartbeat**: `pingInterval` in options sends ping/pong; disconnect if no pong.
- **HTTP fallback**: GET `path/poll?lastEventId=` and POST `path/emit` for clients that fall back from WebSocket (unified client uses these).
- **Distributed WebSocket (Redis)** — Optional adapter to sync broadcast/rooms across instances: `app.ws('/chat', handlers, { adapter: createRedisAdapter(redisClient) })`. Use package **uninet-adapter-redis** (`npm i uninet-adapter-redis redis`). Same API; messages are published to Redis and delivered to local sockets on every instance.

### Client (separate package: uninet-client)

For **fetch**, **createWebSocket**, and **createUninetClient** (WS-first, HTTP fallback, auto-reconnect, cookies), use the **uninet-client** package. No dependency on uninet.

```bash
npm install uninet-client
```

```ts
import { createUninetClient, createWebSocket, fetch } from "uninet-client";
```

```ts
import { createUninetClient } from "uninet";

const client = createUninetClient("http://localhost:3001", {
  path: "/chat",
  transports: ["ws", "http"],
  reconnection: true,
  reconnectionAttempts: Infinity,
  reconnectionDelay: 1000,
  reconnectionDelayMax: 5000,
  withCredentials: true, // send/store cookies
  debug: false,
});

client.on("connect", () => {});
client.on("disconnect", () => {});
client.on("message", (data) => {});
client.on("eventName", (data) => {});

client.emit("eventName", payload, (err, data) => { /* ack */ });
client.connect();
// client.disconnect();
```

- **Auto-reconnect** with exponential backoff.
- **Cookies**: `withCredentials: true` uses a cookie jar (send Cookie, store Set-Cookie).
- **Acknowledgements**: pass a callback as third arg to `emit`; server can reply with `_ack`.

### Built-in upload (dependency-free, HTTP + WS)

No multer; pure Node (Buffer + fs). **Prefer WS** for file upload (chunked over WebSocket), **fallback HTTP** multipart.

**HTTP multipart** — single / multiple / multi-field:

```ts
import { createServer, createUpload } from "uninet";

const app = createServer({ port: 3000 });

app.use(
  createUpload({
    prefix: "file",
    directory: "uploads",
    sizeLimit: 5 * 1024 * 1024,
    fieldName: "file",
    multiple: true,
    maxCount: 3,
    allowedTypes: ["image", "pdf", "doc", "video"],
    // fields: [{ name: "avatar", maxCount: 1 }, { name: "gallery", maxCount: 5 }],
  })
);

app.post("/upload", (req, res) => {
  const urls = req.files; // string[] or Record<string, string[]>
  const body = req.body;   // non-file fields
  res.json({ success: true, files: urls });
});
```

**WS file upload** (prefer for throughput) — client sends `file:start`, `file:chunk` (base64), `file:end`; server replies `file:done` with URL:

```ts
import { createWsFileReceiver } from "uninet";

const receiveFile = createWsFileReceiver({ directory: "uploads", prefix: "wsfile" });

app.ws("/upload", {
  message(ws, data, io) {
    try {
      const p = JSON.parse(data.toString());
      receiveFile(ws, p);
    } catch {}
  },
});
```

### WebSocket client (raw)

```ts
import { createWebSocket } from "uninet";

const ws = createWebSocket("wss://example.com", {
  open() {},
  message(data) {},
  close() {},
  error(err) {},
});
```

### Embedded mode

Pass an existing Node `http.Server`:

```ts
import * as http from "node:http";
import { createServer } from "uninet";

const server = http.createServer();
const app = createServer({ server, ws: true });
app.get("/health", (req, res) => res.json({ ok: true }));
await app.listen();
server.listen(3000);
```

## Types

All public types are exported from `uninet`: `RequestContext`, `ResponseContext`, `Middleware`, `HttpHandler`, `WsHandlers`, `SseStream`, `CreateServerOptions`, `App`, `FetchOptions`, `FetchResponse`, etc.

## Error handling

- `createError(statusCode, message, code?)` — create typed HTTP errors.
- `res.error(err)` — send JSON error (no stack in production).
- `HttpError`, `isHttpError`, `formatError` — for custom handling.

## Dependency map

| Feature        | Dependency   | When                    |
|----------------|-------------|--------------------------|
| HTTP server    | Node `http` | Always                   |
| SSE            | None        | Always (built-in)        |
| WebSocket server | `ws` (optional) | When `ws: true`   |
| WebSocket client | Global `WebSocket` or `ws` | When using `createWebSocket` |
| HTTP client    | Global `fetch` (Node 18+) | When using `fetch` |

## Performance notes

- **Trie-Based Router with O(1) Cache**: Uses O(path segments) matching. Static paths bypass Trie search and segment calculations after matching once, utilizing a fast O(1) map-based lookup cache.
- **Class-Based Contexts**: In Node HTTP mode, `RequestContext` and `ResponseContext` are implemented via optimized V8 classes rather than closure-generating object literals. This significantly reduces Garbage Collection (GC) pressure and overhead.
- **Lazy-Loaded WebSockets**: The `ws` dependency is lazy-loaded only when the first WebSocket upgrade is handled, keeping startup times minimal.
- **Single-Chain Middlewares**: Middleware runs sequentially in a linear array; no nested recursion hooks are allocated.
- **SSE Native Pipelines**: SSE uses raw streaming writers bypassing buffering layers for maximum event throughput.
- **Hot paths:** Use `res.sendPrepared(Buffer.from('{"ok":1}', "utf8"))` for static/semi-static JSON to skip `JSON.stringify` and avoid extra allocations.

## Author

**Arun** — [LinkedIn](https://www.linkedin.com/in/arun-pluskode/) · [GitHub](https://github.com/pluskode) · [pluskode.com](https://pluskode.com/)

## License

MIT
