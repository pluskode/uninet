# 03 — SSE writes status/headers before middleware

## What
For SSE routes, the server writes `200 OK` + SSE headers **before** running the middleware chain. Auth / rate-limit / requestId middlewares therefore cannot reject or modify an SSE connection, and attempting to do so produces a broken response.

## Why
`src/engine/uws-server.ts`, SSE branch:

```ts
if (route.kind === "sse") {
  const reqCtx = createRequestContextFromUws(req, pathOnly, params, search, method);
  const resCtx = createResponseContextFromUws(res);
  res.writeStatus("200 OK");                 // <-- written immediately
  res.writeHeader("Content-Type", "text/event-stream");
  res.writeHeader("Cache-Control", "no-cache");
  res.writeHeader("Connection", "keep-alive");
  const stream = createSseStreamForUws(res);
  const final = () => { Promise.resolve(route.streamFactory(stream, reqCtx)).catch(() => {}); };
  runMiddleware(middlewares, reqCtx, resCtx, final);
  return;
}
```

Problems:

1. `res.writeStatus("200 OK")` + `writeHeader(...)` fire before `runMiddleware`. If an auth middleware then calls `res.status(401).json(...)`, the bridge calls `res.writeStatus("401 ...")` **after** status/headers are already emitted → second `writeStatus` is invalid in uWS; the response is corrupted or the 401 body is never sent.
2. Middlewares that set headers (cors, securityHeaders, requestId) call `res.writeHeader` after the SSE headers — also out-of-order, and they bypass the buffered-header path used elsewhere.
3. The README explicitly states: *"SSE middleware — Global `app.use()` middlewares run before SSE handlers; auth, rate limit, requestId, etc. apply to SSE routes."* The code violates this.

## Fix
- Do **not** write status/headers up front.
- Run the middleware chain first; only when the chain reaches the `final` SSE handler, flush the SSE status/headers (via the same buffered-header flush from issue 01) and hand the stream to `streamFactory`.
- If any middleware already responded (e.g. auth 401, rate-limit 429), `final` must detect `headersSent` and skip starting the stream — the rejection stands.
- Set the SSE headers through `resCtx.setHeader` (buffered) instead of raw `res.writeHeader`, so ordering and middleware overrides work consistently.
