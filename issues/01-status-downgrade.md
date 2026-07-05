# 01 — Response status silently downgraded to 200

## What
When any middleware calls `res.setHeader(...)` (cors, securityHeaders, requestId, structuredLog, rateLimit, compress, etc.), a handler-set status code like `res.status(201).json(...)` is **silently sent as `200`**.

## Why
In `src/engine/uws-bridge.ts`, `ResponseContext.setHeader` calls uWS `res.writeHeader(name, value)` **immediately**:

```ts
setHeader(name, value) {
  res.writeHeader(name, v);   // immediate uWS write
  return resCtx;
}
```

`ResponseContext.status(code)` only stores the code in a local variable — it does **not** call `res.writeStatus`.

uWS requires `writeStatus` to be called **before** `writeHeader`. Per the uWS docs (`src/uws-core/index.d.ts`):
> `writeStatus` … "This has to be called first in any response, otherwise it will be called automatically with '200 OK'."

So the sequence for `res.status(201)` + cors middleware is:

1. `res.status(201)` → sets `statusCode = 201` (no uWS call).
2. cors middleware `res.setHeader("Access-Control-Allow-Origin", "*")` → `res.writeHeader(...)` → uWS **auto-writes `"200 OK"`**.
3. handler `res.status(201).json(...)` → `res.writeStatus("201 Created")` → **too late**, status line already emitted as `200 OK`.

Net effect: every response that goes through a header-setting middleware is forced to `200`, regardless of `res.status(...)`. `201 Created`, `204 No Content`, `401`, `404`, `429` etc. are all wrong.

This breaks the documented behaviour for `cors`, `securityHeaders`, `requestId`, `structuredLog` (injects X-Trace-Id/X-Span-Id), and `rateLimit` (sets `X-RateLimit-*` headers before the 429 check) when used with the default uWS engine.

## Fix
Buffer headers in the uWS response context and flush them in the correct order (`writeStatus` → `writeHeader` → `end`) **inside `res.cork()`** at `json` / `sendPrepared` / `text` / `redirect` / `error` / `end` / `stream` / `download` time.

- `setHeader(name, value)` stores into a `Map<string, string[]>` (multi-value aware).
- `status(code)` only sets the variable (unchanged).
- A private `flushHeaders()` writes `writeStatus(statusLine(code))` then iterates buffered headers calling `writeHeader`, all inside `res.cork(...)`.
- Every terminal method calls `flushHeaders()` before `res.end(...)`.

This guarantees status is written before any header, preserves multi-value `Set-Cookie`, and keeps corked writes for performance.
