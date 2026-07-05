# 14 — All `app.ws()` handlers never run (WebSocket completely broken)

## What
Every WebSocket handler registered with `app.ws(path, { open, message, close, ... })` — including the default `io` namespace's `fireConnection` / `dispatchMessage` / `fireDisconnect` — is silently never invoked. WebSocket connections open and the socket is tracked, but user `open`/`message`/`close`/`error` callbacks never fire.

## Why
`src/engine/uws-server.ts`, WS route registration:

```ts
for (const [wsPath, namespace] of wsNamespaces) {
  const match = router.match("WS", wsPath);
  if (!match || match.route.kind !== "ws") continue;
  const { handlers, params } = match;   // <-- BUG
  ...
  open(ws)      { ... handlers.open?.(extended, reqCtx, namespace); }
  message(ws, message) { ... handlers.message?.(ext, raw, namespace); }
  close(ws)     { ... handlers.close?.(ext); }
}
```

`Router.match()` returns `{ route, params }` — there is no `handlers` key:

```ts
match(method, path): { route: Route; params: Record<string, string> } | null
```

So `const { handlers, params } = match` binds `handlers` to `undefined` (and `params` correctly). Every later `handlers.open?.(...)` / `handlers.message?.(...)` short-circuits on `undefined` and does nothing. TypeScript already reports this:

```
src/engine/uws-server.ts(104,13): error TS2339:
  Property 'handlers' does not exist on type '{ route: Route; params: Record<string, string>; }'.
```

This is the most severe bug in the package: the entire WebSocket feature (custom `app.ws()` handlers *and* the simple `io` API, which routes its connection/message/dispatch through the default namespace's handlers) is non-functional.

## Fix
Destructure from `match.route`, not `match`:

```ts
const { route, params } = match;
const handlers = route.kind === "ws" ? route.handlers : undefined;
```

(The `route.kind` guard is already checked by the `continue` above, but keeping it explicit avoids a second `as` cast.) Then `handlers.open?.(...)`, etc. resolve to the real handlers.
