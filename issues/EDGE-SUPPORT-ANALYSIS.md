# uninet — Edge Runtime Support Analysis

Goal: at `createServer()` init, detect the runtime. If running on an edge
runtime (Cloudflare Workers / Vercel Edge / Deno Deploy), use an edge engine
built on Web standard APIs (`Request`/`Response`, `WebSocketPair`,
`ReadableStream`, `CompressionStream`). Otherwise keep the current uWS engine.

This document lists **what breaks**, **what must change**, and **what cannot be
supported** on edge. No code is implemented here — this is the plan only.

---

## 1. Edge runtimes in scope

| Runtime | Request model | WebSocket | Storage | State across requests |
|---------|---------------|-----------|---------|------------------------|
| **Cloudflare Workers** | `fetch(request, env, ctx)` export | `WebSocketPair` (from upgrade) | R2 / KV / D1 | None per isolate (use Durable Objects) |
| **Vercel Edge Functions** | `export default function(request)` | No first-class WS | Edge Config / KV | None |
| **Deno Deploy** | `fetch(request)` export | `WebSocket` standard API | Deno KV | None per isolate |

Common edge constraints that drive every issue below:
- **No native addons (`.node` / N-API).** uWS is impossible.
- **No `node:http` `IncomingMessage`/`ServerResponse`.** Requests are Web `Request`; responses are Web `Response`.
- **No `node:fs`.** No local disk.
- **Request-scoped execution.** There is no long-lived `app.listen()` process; each request is a fresh invocation (an isolate that may be reused but must not be relied on).
- **No process signals** (`SIGTERM`/`SIGINT`).
- **No `setInterval`-driven long tasks** (a ping loop cannot live across requests).

---

## 2. Hard blockers (architecture-level)

### 2.1 uWS native engine is unusable on edge
`src/uws-core/*.node` are platform/ABI-specific N-API binaries. Edge runtimes
cannot load native addons. `createRequire(import.meta.url)` and
`fileURLToPath(import.meta.url)` also have no meaning on edge (no file URL to a
`.node`). The entire `src/engine/uws-server.ts` + `src/engine/uws-bridge.ts` +
`src/uws-core/*` path is **Node-only**.

→ Required: an **engine abstraction** so `createServer()` can pick
`uws` (Node) vs `edge` (Web APIs) at init. This is the single biggest change.

### 2.2 Server lifecycle: no `app.listen()`
The current model is a long-running TCP server:
```ts
await app.listen();   // blocks; serves until app.close()
```
Edge runtimes do not run a listening server. The entry point is a **exported
fetch handler**:
```ts
// edge
export default { fetch(request, env, ctx) { return app.handle(request, env, ctx); } }
```
→ Required: add an `app.handle(request): Response` method (the edge engine
implements it). `app.listen()` must be a **no-op on edge** (or throw a clear
error telling the user to export a fetch handler). `app.close()` is also a
no-op on edge (no server socket to close).

### 2.3 In-memory state does not persist across requests
Module-level / closure state that the current code relies on:
- `src/io/io.ts` — `let _defaultNs`, `_connectionHandlers`, `_socketAdapterByExt`
- `src/ws/ws-namespace.ts` — `sockets` Map, `rooms` Map, `socketRooms` Map,
  `pendingAcks` Map, `eventBuffer` (connection-state recovery)
- `src/core/rate-limit.ts` — per-instance `store` Map (already per-instance after
  the earlier fix, but still in-memory per isolate)

On edge, an isolate may be recycled between requests, and different requests
from the same client may hit **different isolates**. So:
- WS **rooms**, **broadcast**, **`io.to(id).emit()`**, **ack tracking**, and
  **connection-state recovery buffer** are all **non-functional** unless backed
  by **Durable Objects** (Cloudflare) or an external store.
- **rate-limit** counts only within one isolate → effectively useless for real
  limiting (needs KV / Durable Object / edge-config counter).

→ Required: a **state adapter** interface (`WsStateStore`, `RateLimitStore`)
with an in-memory impl (Node) and a pluggable edge impl (Durable Objects / KV).
The simple `io` API and per-instance WS features need this to work on edge at all.

### 2.4 WebSocket transport is completely different
Current WS path: uWS native upgrade + `ws.getUserData()` + `onData`.
Edge:
- **Cloudflare Workers**: `request.headers.get("upgrade") === "websocket"` →
  `const [client, server] = Object.values(new WebSocketPair()); ctx.acceptWebSocket(server);`
  Hibernatable WS via Durable Objects for stateful rooms/broadcast.
- **Deno Deploy**: standard `WebSocket` API on the upgrade.
- **Vercel Edge**: **no WebSocket support** at all.

The current `WsSocketExtended` abstraction (id/send/emit/join/leave/rooms) is
good and can be reused — only the **transport layer** under it changes.

→ Required: an edge WS adapter that wraps `WebSocketPair`/Durable Object into
the existing `WsSocketExtended` + `WsNamespaceInternal` interfaces. The
`io`/`broadcast`/`rooms`/`ack`/`recovery` features need a Durable Object to be
stateful; without one they degrade to "single-connection echo only".

---

## 3. Per-module compatibility

Legend: ✅ works as-is / trivial · 🔧 needs adapter or rewrite · ❌ unsupported on edge

| Module | Status | Notes |
|--------|--------|-------|
| `core/router.ts` | ✅ | Pure TS trie, no Node deps. Reused verbatim. |
| `core/middleware.ts` | ✅ | Pure TS. Reused verbatim. |
| `core/body-validator.ts` | ✅ | Pure TS. Reused. |
| `core/query-validator.ts` | ✅ | Pure TS. Reused. |
| `core/errors.ts` | 🔧 | `process.env.NODE_ENV` → guard with `typeof process !== "undefined"`. Web Crypto `randomUUID` otherwise. |
| `core/cors.ts` | ✅ | Only sets headers via `res.setHeader`. Works if edge res context implements `setHeader`. |
| `core/cookie-parser.ts` | 🔧 | `createHmac` from `node:crypto` → on CF Workers needs `nodejs_compat` flag, or use Web Crypto `importKey`/`sign`. `res.raw.getHeader`/`setHeader` must exist on edge res. |
| `core/request-id.ts` | 🔧 | `crypto.randomUUID` → use Web Crypto `crypto.randomUUID` (available on edge). |
| `core/structured-log.ts` | 🔧 | `randomUUID` → Web Crypto. `res.raw.on("finish")` → no equivalent; log at response-build time instead. |
| `core/access-log.ts` | 🔧 | `res.raw.on("finish")` + `res.raw.statusCode` → edge must expose status after build. Re-architect to log synchronously when the `Response` is constructed. |
| `core/security-headers.ts` | ✅ | Header-only. Works. |
| `core/rate-limit.ts` | 🔧 | In-memory `Map` → per-isolate only. Needs `RateLimitStore` adapter (KV/Durable Object) for real limiting. `req.raw.socket.remoteAddress` → ❌; use `CF-Connecting-IP`/`X-Forwarded-For`. |
| `core/health.ts` | ✅ | Pure handler. Works. |
| `core/graceful-shutdown.ts` | ❌ | `process.on(SIGTERM/SIGINT)` has no meaning on edge. No-op / not importable on edge. |
| `core/static-files.ts` | ❌ / 🔧 | `node:fs` `statSync`/`readFileSync`/`createReadStream` → no disk. Needs a **binding-backed** static adapter (R2/KV) or asset bindings (CF Workers Assets / Vercel). |
| `core/compress.ts` | 🔧 | `node:zlib` `gzipSync` → use Web `CompressionStream("gzip")` (streaming) on edge. The `onBeforeEnd` hook design from the earlier fix adapts cleanly. |
| `core/context.ts` | 🔧 | Node context (`IncomingMessage`/`ServerResponse`/`fs.createReadStream` for `download`) → edge uses a separate Web context. `res.download` from local fs → ❌. |
| `core/stream-to-file.ts` | ❌ | `node:fs` + `node:stream/promises` pipeline to local disk. No disk on edge. Replace with R2 `put()` streaming. |
| `core/test-client.ts` | ✅ | Already a rejecting stub. Fine. |
| `core/sticky.ts` | ✅ | Header-only. Works. |
| `core/logout-handler.ts` | ✅ | Header-only (`Set-Cookie`). Works if edge res exposes `getHeader`/`setHeader`. |
| `engine/uws-server.ts` | ❌ | Node-only. Not loaded on edge. |
| `engine/uws-bridge.ts` | ❌ | Node-only (uWS `HttpResponse`). Not loaded on edge. |
| `engine/uws-adapter.ts` | ✅ | Just re-exports `createServer`. Fine. |
| `sse/sse.ts` | 🔧 | Writes to `ServerResponse` (`raw.write`). Edge version writes to a `ReadableStream` controller → `Response({ body: stream, headers: {"content-type":"text/event-stream"} })`. The `SseStream` interface is reusable. |
| `upload/create-upload.ts` | ❌ / 🔧 | `fs.writeFileSync` to disk + `parseMultipart`. Multipart parsing itself is pure TS (reusable), but disk storage is ❌. Needs R2 storage adapter. `serveStatic` over `createReadStream` → ❌. |
| `upload/multipart.ts` | ✅ | Pure Buffer parsing. Reusable (feed it the request body bytes). |
| `upload/ws-file-handler.ts` | ❌ / 🔧 | `fs.appendFileSync`/`unlinkSync` to disk. Needs streaming-to-R2. WS itself needs edge transport. |
| `ws/ws-namespace.ts` | 🔧 | Logic reusable, but all state is in-memory → needs Durable Object backing for cross-request/cross-isolate rooms + recovery. |
| `ws/ws-rpc.ts` | 🔧 | Pure logic (builds fake req/res capture). Reusable if the capture `ResponseContext` is engine-agnostic. |
| `io/io.ts` | 🔧 | Singleton module state. On edge, must be backed by a Durable Object stub; otherwise `io.broadcast`/`io.to` only reach sockets in the current isolate. |
| `types.ts` | 🔧 | `RequestContext.raw: IncomingMessage` and `ResponseContext.raw: ServerResponse` are Node-typed. Need to widen `raw` to `unknown`/a union, or split types per engine. |

---

## 4. Required changes (design)

### 4.1 Engine abstraction
```
createServer(options)
  └─ detectRuntime()  →  "cloudflare" | "vercel-edge" | "deno" | "node"
  └─ pick engine:
       node      → uwsEngine  (current src/engine/*)
       edge-*    → edgeEngine (new: src/engine/edge-*.ts)
```
- Define an `Engine` interface: `handleHttp`, `registerWs`, `registerSse`, `listen`, `close`.
- `createServer()` keeps the **same public API** (`use/get/post/ws/sse/...`); only the engine under it changes.
- Edge engine implements `app.handle(request, env?, ctx?): Promise<Response>` and makes `listen()`/`close()` no-ops (with a one-time console warning).

### 4.2 Runtime detection (at init)
Reliable signals:
- Cloudflare Workers: `typeof navigator !== "undefined" && /Cloudflare-Workers/.test(navigator.userAgent)` (primary), plus `globalThis.caches && "WebSocketPair" in globalThis`.
- Vercel Edge: `typeof EdgeRuntime !== "undefined"` (Vercel exposes a global `EdgeRuntime` string).
- Deno Deploy: `typeof Deno !== "undefined"`.
- Node: fallback (presence of `process.versions.node` and absence of the above).

Detection must run **once** in `createServer()` and never import `node:*`
modules on the edge path (edge bundlers will tree-shake, but a top-level
`import * as fs from "node:fs"` in a shared module breaks the build — see 4.4).

### 4.3 Request/Response context for edge
New `createEdgeRequestContext(request: Request)` / `createEdgeResponseContext()`:
- `req.raw` → the Web `Request` (typed as `unknown` or a new `EdgeRequest`).
- `req.body` → parsed from `await request.arrayBuffer()` / `.formData()` / `.json()`.
- `res` buffers status + headers + body, then builds a single `Response` at
  `end()`/`json()`/`text()` time (mirrors the uWS buffered-header fix).
- `res.stream(iterable)` → `new Response(new ReadableStream({ start(controller) {...} }))`.
- `res.cookie/clearCookie` → manipulate the buffered `Set-Cookie` header list.

### 4.4 Import discipline (critical for edge bundlers)
Top-level `import ... from "node:*"` in **shared** modules breaks edge builds
even if the code path isn't reached, because the import is evaluated at module
load. Two options:
- **(A) Lazy imports**: move `node:fs`/`node:zlib`/`node:crypto` imports inside
  the functions that need them, gated by `if (isNode)`. Safer for bundlers but
  loses some tree-shaking clarity.
- **(B) Engine-split modules**: keep Node impls in `src/engine/uws-*` and
  `src/core/*-node.ts`; add `src/core/*-edge.ts` Web-API impls; shared modules
  (`router`, `middleware`, `validators`) stay import-free. Cleaner and the
  recommended approach.

Affected shared modules that currently import `node:*` at top level and would
need splitting/lazy-loading: `compress`, `cookie-parser`, `request-id`,
`structured-log`, `static-files`, `stream-to-file`, `context`, `sse`,
`create-upload`, `ws-file-handler`, `errors`.

### 4.5 Storage / state adapter interfaces
```
WsStateStore      // sockets, rooms, socketRooms, pendingAcks, eventBuffer
RateLimitStore    // get/inc/reset per key+window
FileStorage       // put(stream|bytes), get(name), stat(name)  → R2/KV/blob
```
- Node impls = current in-memory + `fs`.
- Edge impls = Durable Object (WS state, rate limit) + R2 (files). Users wire
  their bindings in `createServer({ edge: { wsStore, rateLimitStore, fileStorage } })`.

### 4.6 IP / remote address
Replace `req.raw.socket.remoteAddress` with a resolver order:
`CF-Connecting-IP` → `X-Real-IP` → `X-Forwarded-For[0]` → `req.raw`'s remote
(only on Node). Update `rate-limit` default key fn and document it.

### 4.7 Compression
- Node: keep `gzipSync` via `onBeforeEnd` hook (current).
- Edge: `CompressionStream("gzip")` wrapped on the response `ReadableStream`.
- Skip when `Accept-Encoding` lacks gzip (unchanged).

---

## 5. What will NOT be supported on edge

| Feature | Why | Workaround |
|---------|-----|------------|
| **uWS engine** | Native `.node` addons not loadable | Edge engine instead |
| **`app.listen()` / `app.close()` lifecycle** | No long-running server | Export `fetch` handler; `listen()` = no-op |
| **`gracefulShutdown`** | No `SIGTERM`/`SIGINT` | Not importable on edge; document as Node-only export |
| **Disk-based upload storage** (`createUpload`, `ws-file-handler`, `stream-to-file`) | No `node:fs` | R2 / KV / blob storage adapter (user provides binding) |
| **`createStatic` from local directory** | No disk | Workers Assets / Vercel static assets, or R2-backed static |
| **`res.download(filePath)` from local fs** | No disk | Stream from R2 instead |
| **WS `pingInterval` heartbeat** | No long-lived process for `setInterval`; CF handles WS liveness via Durable Object hibernation | Drop option on edge; rely on platform |
| **In-memory WS rooms/broadcast/recovery/ack across requests** | Isolates don't share memory | Durable Object backing required; without it, only same-isolate sockets reachable |
| **In-memory `rateLimit` across requests** | Same isolate-recycling issue | KV / Durable Object counter store |
| **`accessLog`/`structuredLog` via `res.raw.on("finish")`** | No `ServerResponse` finish event | Log synchronously at `Response` build time |
| **Vercel Edge WebSocket** | Platform has no WS | Document; WS only on CF Workers / Deno on edge |
| **`createWsServer` / `ws` package path** | Already dead code (issue 11); edge uses platform WS | Remove (already planned) |

---

## 6. What works on edge with little/no change

- Trie router + route matching (pure TS).
- Linear middleware runner.
- `bodyValidator` / `queryValidator` (Zod-style `.parse`).
- `cors`, `securityHeaders`, `requestId` (Web Crypto `randomUUID`).
- `health`, `sticky`, `logout-handler` (header-only).
- `parseMultipart` (pure Buffer parsing) — feed it `await request.arrayBuffer()`.
- SSE semantics (via `ReadableStream`) — the `SseStream` interface is reusable.
- RPC-over-WS logic in `ws-rpc.ts` (capture response is engine-agnostic).

---

## 7. Proposed public API on edge

```ts
// Cloudflare Workers
import { createServer, cors } from "uninet";

const app = createServer({ port: 0, cors: true }); // port ignored on edge
app.get("/hello", (req, res) => res.json({ ok: true }));

export default {
  async fetch(request: Request, env, ctx) {
    return app.handle(request, env, ctx);   // new method, edge engine
  },
};
```

- Same `createServer` + `app.get/post/use/ws/sse` API.
- New: `app.handle(request, env?, ctx?)` for the fetch export (no-op on Node
  engine, or usable via a Node `http`→`Request` shim).
- `createServer({ edge: { wsStore, rateLimitStore, fileStorage } })` to wire
  Durable Objects / R2 / KV.
- `app.listen()` logs a warning and does nothing on edge.

---

## 8. Effort / risk summary

| Workstream | Size | Risk |
|-----------|------|------|
| Engine abstraction + runtime detection | Large | Medium — must not break current Node API |
| Edge request/response context | Medium | Low — mirrors the uWS buffered-header design |
| Edge SSE via ReadableStream | Small | Low |
| Edge WS via WebSocketPair + Durable Object | Large | High — stateful WS on edge is the hardest part |
| Storage/state adapter interfaces | Medium | Medium — API surface for users to wire bindings |
| Split `node:*` imports out of shared modules | Medium | Low but tedious — touches ~12 files |
| compress / cookie / log / IP edge impls | Small each | Low |
| Docs + type widening (`raw` union) | Small | Low |

Biggest unknowns: Durable Object design for WS rooms/broadcast/recovery, and
how much of the Socket.IO-style `io` API can be preserved on edge without
forcing every user to deploy a Durable Object.

**Recommendation**: ship edge support in phases —
1. HTTP-only edge engine (GET/POST/middleware/cors/SSE/validators) — covers most APIs.
2. R2-backed upload + static.
3. Durable-Object-backed WS (rooms/broadcast/recovery) as an optional add-on.
Mark WS + stateful features as "edge: requires Durable Object" in docs.
