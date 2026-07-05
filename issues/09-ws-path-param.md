# 09 — WS `open` uses literal `wsPath` for param routes

## What
For a parametric WebSocket route such as `/chat/:roomId`, the `RequestContext.path` passed to `handlers.open` is the literal pattern string `"/chat/:roomId"`, not the actual matched URL like `"/chat/abc"`.

## Why
`src/engine/uws-server.ts`, WS `open`:

```ts
const pathOnly = (ws as unknown as { url?: string }).url ?? wsPath;
const reqCtx = createRequestContextFromUws(
  { getUrl: () => pathOnly, ... } as UwsReq,
  pathOnly,
  params
);
```

A uWS `WebSocket` has no `url` property, so `(ws as ...).url` is always `undefined` and the fallback `wsPath` (the registered pattern) is used. `params` is populated correctly, so `reqCtx.params.roomId` works, but `reqCtx.path` is wrong — any handler logging or echoing `req.path` gets the pattern.

## Fix
Capture the actual upgrade URL in the `upgrade` callback (where `req` is still valid) and stash it on the user-data object, then read it in `open`:

```ts
upgrade(res, req, context) {
  const url = req.getUrl() || wsPath;
  const userData = { ext: undefined, url };
  res.upgrade(userData, ...);
},
open(ws) {
  const ud = ws.getUserData();
  const pathOnly = (ud as { url?: string }).url ?? wsPath;
  ...
}
```
