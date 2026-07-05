# 13 — `rate-limit` module-level `store` shared across instances

## What
`const store = new Map<string, Entry>()` is declared at module scope, so every `rateLimit(...)` middleware instance shares the same counter map.

## Why
`src/core/rate-limit.ts`:

```ts
const store = new Map<string, Entry>();   // module-level

export function rateLimit(options: RateLimitOptions): Middleware {
  ...
  const k = options.paths ? getKey(req) + "::" + path : getKey(req);
  ...
}
```

- If an app mounts two `rateLimit` middlewares with different `windowMs`/`max` on overlapping paths, they share counters keyed only by IP (or IP+path when `paths` is set). Counts from one limiter bleed into the other.
- The store also never shrinks except the `prune()` triggered when `store.size > 10000`, so for high-cardinality keys it grows unbounded between prunes.

## Fix
- Move `store` inside `rateLimit()` so each middleware has its own map.
- Keep `prune()` behaviour per-instance.
