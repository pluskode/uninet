# uninet — Issues & Fixes

Audit of the `uninet` server package (HTTP / WebSocket / SSE, uWS engine).
Each issue is documented in its own file with **What**, **Why**, and **Fix**.

## Critical (broken core functionality on the default uWS engine)

| # | Issue | File | Impact |
|---|-------|------|--------|
| 14 | [All `app.ws()` handlers never run (WebSocket completely broken)](./14-ws-handlers-never-run.md) | `src/engine/uws-server.ts` | `handlers` destructured from the wrong object → every `app.ws()` open/message/close + the default `io` API silently never fires. |
| 15 | [CJS build crashes on load (`import.meta.url` empty)](./15-cjs-import-meta.md) | `src/engine/uws-server.ts` | `require("uninet")` (the `main` entry) throws because `import.meta.url` is empty in the CJS bundle. |
| 01 | [Response status silently downgraded to 200](./01-status-downgrade.md) | `src/engine/uws-bridge.ts` | Any header-setting middleware (cors, securityHeaders, requestId, structuredLog, rateLimit) makes `res.status(201/401/...)` collapse to `200`. |
| 02 | [`res.raw` shim missing `setHeader`/`getHeader`/`write`/`end`](./02-raw-shim-incomplete.md) | `src/engine/uws-bridge.ts` | `compress`, `res.cookie()`/`res.clearCookie()`, `createStatic`, upload `serveStatic`, `createLogoutHandler` all throw `... is not a function`. |
| 03 | [SSE writes status/headers before middleware](./03-sse-status-before-middleware.md) | `src/engine/uws-server.ts` | Auth / rateLimit / requestId cannot reject or alter SSE routes; double `writeStatus` breaks the response. Contradicts README ("SSE middleware … auth, rate limit … apply to SSE routes"). |
| 04 | [`cookie-parser` `getCrypto()` broken in ESM](./04-cookie-signing-broken.md) | `src/core/cookie-parser.ts` | Signed cookies never work under ESM (`require` undefined); `sign()` silently returns the unsigned value. |
| 05 | [`compress` crashes on uWS](./05-compress-crash.md) | `src/core/compress.ts` | `raw.end.bind(raw)` → `TypeError: Cannot read properties of undefined` because the uWS `raw` shim has no `end`. |

## Medium (correctness / robustness)

| # | Issue | File | Impact |
|---|-------|------|--------|
| 06 | [uWS `onAborted` not tracked](./06-onaborted-not-tracked.md) | `src/engine/uws-server.ts` | Async handlers write to an aborted uWS response → throws / corrupted responses. |
| 07 | [`res.stream()` ignores backpressure](./07-stream-backpressure.md) | `src/engine/uws-bridge.ts` | `res.write()` return value ignored; large streams can lose data / build unbounded backpressure. |
| 08 | [`parseQuery` drops 3rd+ repeated no-value key](./08-parsequery-repeated-keys.md) | `src/core/context.ts`, `src/engine/uws-bridge.ts` | `?a&a&a` → `["",""]` instead of `["","",""]`. |
| 09 | [WS `open` uses literal `wsPath` for param routes](./09-ws-path-param.md) | `src/engine/uws-server.ts` | `reqCtx.path` for `/chat/:id` is the literal pattern, not the matched URL. |

## Minor (cleanup / dead code / docs)

| # | Issue | File | Impact |
|---|-------|------|--------|
| 10 | [`ws-namespace` adapter `_remove` override is a no-op; `unsub` never called](./10-adapter-dead-code.md) | `src/ws/ws-namespace.ts` | Dead override; adapter never unsubscribed. |
| 11 | [`ws/ws-server.ts` `createWsServer` is dead code; `ws` optional dep never used](./11-dead-ws-server.md) | `src/ws/ws-server.ts` | uWS handles WS natively; `createWsServer`/`loadWs` never called. |
| 12 | [README documents `engine: "node"` option that does not exist](./12-engine-option-doc-mismatch.md) | `README.md` vs `src/core/server.ts` | Documented API does not exist; misleads users. |
| 13 | [`rate-limit` module-level `store` shared across instances](./13-ratelimit-shared-store.md) | `src/core/rate-limit.ts` | Multiple `rateLimit()` middlewares share counters. |

All fixes are applied in this pass; see the "Fix" section of each file.
