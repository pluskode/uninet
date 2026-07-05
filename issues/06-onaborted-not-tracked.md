# 06 — uWS `onAborted` not tracked

## What
If a client disconnects while an async handler or body read is in flight, the handler still calls `res.json(...)` / `res.end()` on the now-invalid uWS response, which throws inside uWS or silently drops the response.

## Why
`src/engine/uws-server.ts` registers an empty abort handler:

```ts
res.onAborted(() => {});   // no state recorded
```

uWS' contract: *"When this event emits, the response has been aborted and may not be used."* Because no flag is set, `runHandler` / `final` / `stream` all proceed to write to `res` after abort → undefined behaviour (throws or lost writes).

## Fix
- Add an `aborted: boolean` closure flag, set it in `onAborted`.
- Guard every write path (`json`, `sendPrepared`, `text`, `redirect`, `error`, `end`, `stream`, `download`, `setHeader` flush) with `if (aborted) return;` in the bridge.
- In `uws-server.ts`, skip `runHandler`/`final` when aborted; in the `onData` handler, ignore chunks after abort.
