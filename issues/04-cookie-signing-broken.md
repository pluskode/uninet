# 04 — `cookie-parser` `getCrypto()` broken in ESM (signed cookies never work)

## What
`res.cookie(name, value, { signed: true })` is supposed to produce an HMAC-signed cookie (`s:value.<sig>`). Under ESM it never signs — the raw value is stored instead — and there is no error.

## Why
`src/core/cookie-parser.ts`, `getCrypto()`:

```ts
function getCrypto(): typeof import("node:crypto") | null {
  try {
    if (typeof require !== "undefined") return require("node:crypto") as ...;
  } catch { /* ignore */ }
  try {
    const { createRequire } = require("node:module") as ...;   // <-- require is undefined in ESM
    const u = (typeof import.meta !== "undefined" && (import.meta as { url?: string }).url) || "";
    return createRequire(u)("node:crypto") as ...;
  } catch {
    return null;
  }
}
```

- The package is `"type": "module"` (ESM). In ESM, `require` is **not defined**, so the first branch is skipped (`typeof require !== "undefined"` is false).
- The fallback then calls `require("node:module")` — but `require` is still undefined → `ReferenceError`, caught → returns `null`.
- `sign()` checks `if (!crypto) return value;` → returns the **unsigned** value silently.

So signed cookies are completely non-functional, and because it fails open (no throw), the bug is invisible.

## Fix
- Import `node:crypto` and `node:module` with static ESM `import` at the top of the file (they're built-ins, always available, tree-shakeable).
- `sign()` uses the directly-imported `createHmac`. No runtime `require`/`createRequire` needed.
- Remove `getCrypto()` entirely.

```ts
import { createHmac } from "node:crypto";
function sign(value: string, secret: string): string {
  const h = createHmac("sha256", secret);
  h.update(value);
  return `s:${value}.${h.digest("hex").slice(0, 32)}`;
}
```
