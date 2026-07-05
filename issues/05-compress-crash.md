# 05 — `compress` crashes on uWS (`raw.end` undefined)

## What
Using `app.use(compress(...))` with the default uWS engine throws `TypeError: Cannot read properties of undefined (reading 'bind')` on the first response.

## Why
`src/core/compress.ts` monkey-patches `res.raw.end`:

```ts
const raw = res.raw;
const originalEnd = raw.end.bind(raw);   // raw.end is undefined on the uWS shim
raw.end = function (...) { ... };
```

On the uWS engine, `res.raw` is the bridge shim which (before issue 02's fix) has no `end` method, so `raw.end` is `undefined` and `undefined.bind(...)` throws.

Even after issue 02 adds an `end` to the shim, monkey-patching `res.raw.end` is fragile: it intercepts only the `end(chunk)` path, but the bridge's `json`/`text`/`sendPrepared` call `res.end(...)` (the uWS method) directly via `resCtx` methods, not via `res.raw.end`. So patching `res.raw.end` would **not** actually compress JSON/text responses — compression would silently no-op for the common path.

## Fix
Replace the `res.raw.end` monkey-patch with a cooperative hook on the `ResponseContext`:

- Add an optional `onBeforeEnd?: (body: Buffer) => Buffer` hook on the bridge response context (and on the Node context for parity). The terminal methods (`json`, `sendPrepared`, `text`, `end` with body) run the body buffer through this hook before emitting.
- `compress()` installs a hook that:
  - skips when `Accept-Encoding` lacks `gzip`,
  - skips bodies below `threshold`,
  - gzips and sets `Content-Encoding: gzip` + `Content-Length` via `res.setHeader` (buffered, correct order).
- This works on both engines and does not depend on `res.raw.end` existing.
