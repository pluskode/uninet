# 11 — `ws/ws-server.ts` `createWsServer` is dead code; `ws` optional dep never used

## What
The `ws`-based WebSocket server (`createWsServer` + `loadWs`) is never called. uWS handles WebSocket upgrades natively in `src/engine/uws-server.ts`. The `ws` optional dependency is listed in `package.json` but never loaded at runtime.

## Why
- `src/core/server.ts` imports only `createWsNamespace` (a re-export) and the `HandleRpc`/`RpcPayload` **types** from `ws/ws-server.ts`. It never imports or calls `createWsServer`.
- `src/engine/uws-server.ts` registers WS routes directly on the uWS app via `uwsApp.ws(...)`.
- `loadWs()` / `WebSocketServer` / the `server.on("upgrade", ...)` path in `ws/ws-server.ts` is unreachable.
- The README says *"Optional `ws` is lazy-loaded when the first upgrade is handled"* — this is inaccurate; upgrades are handled by uWS.

Net effect: ~150 lines of dead code, a misleading `ws.d.ts` ambient module declaration, and an optional dependency that is never used.

## Fix (kept minimal — behaviour-preserving)
- Keep `createWsNamespace` re-export and the `HandleRpc`/`RpcPayload` type exports (still used).
- Remove the unused `createWsServer`, `loadWs`, `wsModule`, `PING`/`PONG`, `WebSocketLike`, and the `ws` import path so the file no longer references the `ws` package.
- Leave `package.json` `optionalDependencies.ws` in place (harmless) but correct the README wording (issue 12).
