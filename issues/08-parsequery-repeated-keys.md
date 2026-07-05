# 08 — `parseQuery` drops 3rd+ repeated no-value key

## What
For a query string like `?a&a&a`, the parser produces `["", ""]` (two entries) instead of `["", "", ""]` (three). Repeated keys **with** values (`?a=1&a=2&a=3`) work correctly.

## Why
Both `src/core/context.ts` and `src/engine/uws-bridge.ts` share the same buggy branch for a part with no `=`:

```ts
if (i === -1) {
  const k = decodeURIComponent(part.replace(/\+/g, " "));
  out[k] = out[k] === undefined
    ? ""
    : (Array.isArray(out[k]) ? out[k] : [out[k] as string, ""]);
}
```

- 1st `a` → `out["a"] = ""`.
- 2nd `a` → not array → `out["a"] = ["", ""]`.
- 3rd `a` → **is** an array → `out["a"] = out["a"]` (re-assigns the same array, **no push**).

So the third and later occurrences are silently dropped.

## Fix
Push into the array when it already exists:

```ts
if (i === -1) {
  const k = decodeURIComponent(part.replace(/\+/g, " "));
  if (out[k] === undefined) out[k] = "";
  else if (Array.isArray(out[k])) (out[k] as string[]).push("");
  else out[k] = [out[k] as string, ""];
}
```

Applied to both `context.ts` and `uws-bridge.ts`.
