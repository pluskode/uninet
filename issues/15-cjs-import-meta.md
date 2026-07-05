# 15 — CJS build crashes on load (`import.meta.url` empty)

## What
The CommonJS entry point (`dist/index.cjs`, declared as `package.json` `main`) throws at module load time, so `require("uninet")` fails immediately.

## Why
`src/engine/uws-server.ts` computes `__dirname`/`require` from `import.meta.url`:

```ts
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
```

tsup emits a warning when building the CJS bundle:

```
"import.meta" is not available with the "cjs" output format and will be empty
```

In the CJS bundle `import.meta.url` is `""`, so:
- `fileURLToPath("")` throws `TypeError` / `ERR_INVALID_URL` at the top of the module → `require("uninet")` rejects before any export is reachable.
- Even if it didn't throw, `createRequire("")` would produce a broken require.

The ESM bundle (`dist/index.js`) is unaffected because `import.meta.url` is valid there.

## Fix
Detect the runtime format and use the CJS globals when present, falling back to `import.meta.url` for ESM:

```ts
const cjsFilename =
  typeof __filename !== "undefined" ? __filename : undefined;
const require = createRequire(
  (cjsFilename ?? import.meta.url) as string
);
const __dirname = path.dirname(
  cjsFilename ? cjsFilename : fileURLToPath(import.meta.url)
);
```

`typeof __filename` is safe for the undeclared ESM case (returns `"undefined"`), and the CJS bundle keeps the real `__filename`/`__dirname` so the vendored `src/uws-core` binary resolves correctly under both formats.
