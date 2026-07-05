# 12 — README documents `engine: "node"` option that does not exist

## What
The README tells users to switch engines with `createServer({ engine: "node" })`, but `CreateServerOptions` has no `engine` field and `createServer` never reads one. The server is always uWS.

## Why
`README.md`:
> **Engine:** Default is **uWS** … Use `createServer({ engine: "node" })` to use Node's built-in HTTP server (e.g. for compatibility or testing).

`src/types.ts` `CreateServerOptions` — no `engine` property.
`src/core/server.ts` `createServer` — never references `options.engine`.

A user following the docs and passing `engine: "node"` gets uWS anyway (the option is silently ignored), and may expect Node `http` behaviour (e.g. `createTestClient`, in-process supertest) that is not provided — `createTestClient` explicitly rejects with "uWS only".

## Fix
- Remove the `engine: "node"` paragraph from `README.md` and clarify that the server is uWS-only (with the vendored `src/uws-core` binaries).
- Note that integration tests should hit the listening server over HTTP (already what `createTestClient` says).
