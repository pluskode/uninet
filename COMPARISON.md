# uninet — Comparison & benchmarks

How **uninet** compares to Express, Socket.IO, Fastify, and Hono — and where it fits in the Node.js server ecosystem.

---

## 1. At a glance

| | uninet | Express | Socket.IO | Fastify | Hono |
|---|--------|---------|-----------|---------|------|
| **Focus** | HTTP + WS + SSE, one stack | HTTP, minimal | Real-time (WS) | HTTP, performance | HTTP, edge + Node |
| **Routing** | Trie, O(segments) | Linear/regex | N/A | Radix tree | Linear |
| **WebSocket** | Built-in (io, rooms, broadcast) | Via ws/engine | Core product | Via plugin | Via adapter |
| **SSE** | Built-in | Manual | No | Via plugin | Via adapter |
| **Server/client** | Split (uninet + uninet-client) | N/A | Same package | N/A | N/A |
| **Default engine** | uWS (high throughput) | Node `http` | Node `http` + custom WS | Node `http` | Depends (Node/edge) |

---

## 2. Socket.IO–style API

uninet’s WebSocket API is designed to feel familiar if you’ve used Socket.IO:

- **Single `io`** — `import { io } from "uninet"`; default namespace at path `"/"` when `ws: true`.
- **Rooms** — `socket.join(roomId)`, `io.to(roomId).emit(event, data)`.
- **Broadcast** — `io.broadcast(event, data)`, `io.broadcastExcept(socketId, event, data)`.
- **Target one socket** — `io.to(socketId).emit(event, data)`.
- **Current user from HTTP** — `io.emit(req, event, data)` (uses `req.socketId`; no error if missing).
- **Connection lifecycle** — `io.on("connection", (socket) => { ... })`; `socket.on("message", fn)`, `socket.on("disconnect", fn)`.
- **Recovery** — Server buffers last N events; client sends `lastEventId` on reconnect.
- **HTTP fallback** — GET `/poll`, POST `/emit` when WebSocket isn’t available.

So you get Socket.IO-like ergonomics without the Socket.IO protocol dependency; works with **uninet-client** (WS-first, HTTP fallback, auto-reconnect, cookies).

---

## 3. Feature comparison (server)

| Feature | uninet | Express | Socket.IO | Fastify | Hono |
|--------|--------|---------|-----------|---------|------|
| HTTP routes (get/post/put/delete/patch) | ✅ | ✅ | ❌ | ✅ | ✅ |
| Middleware chain | ✅ | ✅ | ❌ | ✅ | ✅ |
| CORS, body parser, cookies | ✅ (opt-in) | Via middleware | N/A | Via plugin | Via middleware |
| Static files | ✅ createStatic | express.static | N/A | @fastify/static | Via adapter |
| File upload (multipart) | ✅ createUpload (no multer) | multer etc. | N/A | @fastify/multipart | Manual |
| WebSocket (broadcast, rooms) | ✅ io + app.ws | Via ws/engine | ✅ | Via plugin | Via adapter |
| SSE | ✅ | Manual | ❌ | Via plugin | Via adapter |
| Health check helper | ✅ health() | Manual | N/A | Manual | Manual |
| Graceful shutdown | ✅ gracefulShutdown() | Manual | Manual | Manual | Manual |
| Rate limit, access log, security headers | ✅ | Via middleware | N/A | Via plugin | Via middleware |
| Schema validation (body/query) | ✅ (Zod-style) | Manual | N/A | JSON Schema | Zod etc. |
| Request ID / structured log | ✅ | Manual | N/A | Via plugin | Manual |

---

## 4. Client & SDK

- **uninet** — Server only. Client is **uninet-client** (separate package): `fetch`, `createWebSocket`, `createUninetClient` (REST + realtime, WS-first, HTTP fallback).
- **Express** — No official client; use fetch/axios.
- **Socket.IO** — Official client (same repo); protocol-coupled.
- **Fastify** — No official client; use fetch/axios.
- **Hono** — No official client; use fetch.

uninet + uninet-client give you one server API and one client API that work together (Socket.IO–style events, REST, cookies, reconnection) without sharing a single monolithic package.

---

## 5. Performance & throughput

- **Engine** — uninet defaults to **uWS** for the HTTP server, which typically gives higher req/s than Node’s built-in `http` in benchmarks.
- **Router** — Trie-based; O(path segments), no regex on the hot path.
- **Body** — Read once; parsed as JSON or text; no repeated parsing.
- **Middleware** — Single linear chain; no recursion.
- **Hot path tip** — Use `res.sendPrepared(Buffer.from('{"ok":1}', "utf8"))` to avoid `JSON.stringify` for static/semi-static JSON.

Benchmarks depend on hardware, OS, and workload. In our test-02 style (GET + POST mix, mock DB delay, 5s run, concurrency 1000), uninet (uWS) has been in the **tens of thousands of req/s** range on typical dev machines. For your stack, run your own benchmarks (e.g. `examples/test-02`).

---

## 6. When to use uninet

- You want **one server** for HTTP, WebSocket, and SSE.
- You like **Socket.IO–style** events (io, broadcast, rooms) but don’t want the Socket.IO protocol.
- You want **high throughput** (uWS) and a **simple middleware model**.
- You’re fine with **separate client package** (uninet-client) for browser, Node, or React Native.

---

## 7. When to consider something else

- **Edge-only** (Vercel Edge, Cloudflare Workers, etc.) — Hono or framework targeting that runtime may fit better; uninet targets Node.js.
- **Socket.IO protocol** — If you must talk to existing Socket.IO servers/clients, use Socket.IO.
- **JSON Schema everywhere** — Fastify’s first-class JSON Schema might be preferable; uninet uses Zod-style `.parse()`.

---

## 8. Package size & dependencies

- **uninet** — Small surface; optional `ws` when `ws: true`; optional `zod` for body validator. uWS native addon is included for the default engine.
- **uninet-client** — No dependency on uninet; uses global `fetch` and `WebSocket` (or polyfill in React Native).

---

## 9. Migration notes

- **From Express** — Routes and middleware map conceptually; replace `app.use(express.json())` with `bodyParser` (or `createServer({ bodyParser: true })`). Use `createServer`, `app.get/post/...`, `app.use`.
- **From Socket.IO** — Use `io.on("connection", ...)`, `io.broadcast`, `io.to(id).emit`; connect client with uninet-client to path `"/"` (default) or your custom `app.ws(path)`.

---

## 10. Summary table (quick reference)

| Aspect | uninet |
|--------|--------|
| **HTTP** | ✅ uWS by default, trie router, middleware |
| **WebSocket** | ✅ Simple `io` API + app.ws() for custom path |
| **SSE** | ✅ Built-in |
| **Client** | uninet-client (separate package) |
| **Validation** | Zod-style (optional zod) |
| **Upload** | Built-in (no multer) |
| **Platform** | Node.js (Windows, macOS, Linux) |

---

## 11. Platform support {#11-platform-support}

| Environment | uninet (server) | uninet-client |
|-------------|------------------|----------------|
| **Node.js** (Windows, macOS, Linux) | ✅ | ✅ |
| **Browser** | ❌ | ✅ (fetch, WebSocket, uninetClient) |
| **React Native** | ❌ | ✅ (with wsFactory for WebSocket) |
| **Android / iOS** | ❌ | ✅ via React Native or WebView |
| **Electron** | ✅ (Node main process) | ✅ (renderer or main) |

- **Server** runs on Node.js only (uWS native addon is built for Node).
- **Client** (uninet-client) runs anywhere JavaScript runs: browser, Node, React Native, etc. Same API; use `wsFactory` when the environment doesn’t provide a global `WebSocket`.

---

*For feature-by-feature examples, see [Features-example.md](Features-example.md). For WebSocket and `io` usage, see [webscokets-example.md](webscokets-example.md).*
