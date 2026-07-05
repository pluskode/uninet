# 10 — `ws-namespace` adapter `_remove` override is a no-op; `unsub` never called

## What
When an adapter (e.g. Redis) is provided, `createWsNamespace` captures the unsubscribe function but never calls it, and overrides `_remove` to do nothing extra.

## Why
`src/ws/ws-namespace.ts`:

```ts
if (adapter) {
  const unsub = adapter.subscribe(path, (msg) => ns._deliverFromRemote(msg));
  if (typeof unsub === "function") {
    const origRemove = ns._remove.bind(ns);
    ns._remove = (socket) => {
      origRemove(socket);
      // Optionally unsubscribe when last socket leaves (not required for Redis)
    };
  }
}
```

- `unsub` is captured but never stored or invoked → memory leak / dangling subscription for the lifetime of the process.
- The `_remove` override is identical to `origRemove` (no extra behaviour) → dead code that only adds confusion.

## Fix
- Drop the no-op `_remove` override.
- Return/expose the `unsub` (e.g. attach as `ns._close?.()` so the server can unsubscribe on `app.close()`), or at minimum store it so a future close path can call it. For now, removing the dead override and storing `unsub` on the namespace for later cleanup is the safe minimal fix.
