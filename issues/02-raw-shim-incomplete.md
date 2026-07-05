# 02 — `res.raw` shim missing `setHeader` / `getHeader` / `write` / `end`

## What
Several built-in middlewares touch `res.raw` directly. On the uWS engine, `ResponseContext.raw` is a tiny shim that only exposes `headersSent`, `statusCode`, and `on("finish", ...)`. It has **no** `setHeader`, `getHeader`, `write`, or `end` methods, so these middlewares throw `TypeError: ... is not a function` at runtime.

## Why
`src/engine/uws-bridge.ts` builds `raw` as:

```ts
const raw = {
  get headersSent() { return headersSent; },
  get statusCode() { return statusCode; },
  on(ev, fn) { if (ev === "finish") finishCallbacks.push(fn); return raw; },
};
```

Affected call sites (all reach `res.raw.*` directly):

- `src/core/cookie-parser.ts` — `res.cookie()` / `res.clearCookie()` call `res.raw.getHeader("Set-Cookie")` and `res.raw.setHeader("Set-Cookie", arr)`. → **setting/clearing cookies crashes**.
- `src/core/logout-handler.ts` — `res.raw.getHeader("Set-Cookie")` + `res.raw.setHeader(...)`. → **logout crashes**.
- `src/core/compress.ts` — `raw.end.bind(raw)`; `raw.end` is `undefined`. → **`compress` crashes on first response** (see issue 05).
- `src/core/static-files.ts` — `res.raw.end(content)` and `stream.pipe(res.raw)`. → **static serving crashes**; pipe target is not a writable stream.
- `src/upload/create-upload.ts` — `stream.pipe(res.raw)` for `serveStatic`. → **upload static serving crashes**.
- `src/core/access-log.ts`, `structured-log.ts`, debug middleware — `res.raw.on("finish", ...)` (works, but only because `on` exists).

`res.raw` is typed as `ServerResponse`, so TypeScript does not catch this — the shim just doesn't fulfil the contract the middlewares rely on.

## Fix
Make the uWS `raw` shim a proper adapter that delegates to the real uWS `HttpResponse`:

- `setHeader(name, value)` → store in the same buffered-headers map used by issue 01 (so ordering vs `writeStatus` stays correct), and keep a parallel `headerLookup` for `getHeader`.
- `getHeader(name)` → read from `headerLookup` (case-insensitive).
- `write(chunk)` → `res.write(chunk)` (corked).
- `end(body?)` → flush headers (status first), then `res.end(body)`; emit `finish` callbacks. Idempotent (no-op if `headersSent`).
- `on(event, fn)` → keep existing `finish` support; also forward `"close"` to the same finish path.

This makes `compress`, `res.cookie()`, `res.clearCookie()`, `createStatic`, upload `serveStatic`, and `createLogoutHandler` work on the uWS engine without changing their source — they keep calling `res.raw.*` as before.
