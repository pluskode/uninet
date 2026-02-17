# uninet — Feature examples (production-ready)

Har feature ke liye kam-az-kam 2 examples. Server package (uninet) ke saare capabilities cover kiye gaye hain.

---

## 1. createServer — Server options

**Example 1 — API server (CORS, timeout, no WS)**  
```ts
import { createServer } from "uninet";

const app = createServer({
  port: Number(process.env.PORT) || 3000,
  host: process.env.HOST || "0.0.0.0",
  timeout: 30_000,
  maxBodySize: 10 * 1024 * 1024, // 10MB
  cors: { origin: process.env.CLIENT_ORIGIN || "*", credentials: true },
  bodyParser: true,
  cookieParser: true,
  accessLog: { format: "short", ignorePaths: ["/health"] },
  securityHeaders: { hsts: true },
});

app.get("/health", (_req, res) => res.json({ ok: true }));
await app.listen();
```

**Example 2 — Real-time app (WS + SSE + recovery)**  
```ts
import { createServer } from "uninet";

const app = createServer({
  port: 4000,
  host: "0.0.0.0",
  ws: true,
  sse: true,
  pingInterval: 25_000,
  recoveryBufferSize: 100,
  wsCompression: true,
  cors: { origin: ["https://app.example.com"], credentials: true },
  accessLog: { format: "short", ignorePaths: ["/chat/poll", "/events"] },
});

// ... routes
await app.listen();
```

---

## 2. HTTP routes — GET, POST, PUT, DELETE, PATCH

**Example 1 — REST resource with prefix**  
```ts
import { createServer } from "uninet";

const app = createServer({ port: 3000 });

app.get("/api/health", (_req, res) => res.json({ status: "ok" }));

app.prefix("/api/users", (r) => {
  r.get("/", listUsers);
  r.get("/:id", getUser);
  r.post("/", createUser);
  r.put("/:id", updateUser);
  r.delete("/:id", deleteUser);
});

async function listUsers(req: import("uninet").RequestContext, res: import("uninet").ResponseContext) {
  const page = Number(req.query?.page) || 1;
  const limit = Number(req.query?.limit) || 20;
  res.json({ data: [], page, limit });
}
async function getUser(req: import("uninet").RequestContext, res: import("uninet").ResponseContext) {
  const id = req.params.id;
  if (!id) return res.status(400).json({ error: "Missing id" });
  res.json({ id, name: "User" });
}
async function createUser(req: import("uninet").RequestContext, res: import("uninet").ResponseContext) {
  const body = req.body as { name: string };
  res.status(201).json({ id: "1", ...body });
}
async function updateUser(req: import("uninet").RequestContext, res: import("uninet").ResponseContext) {
  res.json({ id: req.params.id, updated: true });
}
async function deleteUser(req: import("uninet").RequestContext, res: import("uninet").ResponseContext) {
  res.status(204).end();
}

await app.listen();
```

**Example 2 — Path params and query**  
```ts
app.get("/api/orders/:orderId/items", (req, res) => {
  const { orderId } = req.params;
  const status = req.query.status as string | undefined;
  res.json({ orderId, status: status ?? "all", items: [] });
});

app.get("/api/search", (req, res) => {
  const q = req.query.q as string | undefined;
  const limit = Math.min(Number(req.query.limit) || 10, 100);
  res.json({ query: q, limit, results: [] });
});
```

---

## 3. Middleware — auth, req.context

**Example 1 — JWT auth and req.context**  
```ts
import { createServer } from "uninet";

const app = createServer({ port: 3000 });
app.use((req, res, next) => {
  req.context = req.context ?? {};
  return next();
});

const PUBLIC = ["/health", "/api/auth/login", "/api/auth/register"];
app.use((req, res, next) => {
  if (PUBLIC.some((p) => req.path === p || req.path.startsWith(p + "/"))) return next();
  const token = req.headers.authorization?.replace(/^Bearer\s+/i, "") ?? req.cookies?.token;
  if (!token) return res.status(401).json({ error: "Unauthorized" });
  try {
    const payload = verifyToken(token); // your JWT verify
    (req.context as Record<string, unknown>).userId = payload.sub;
    return next();
  } catch {
    return res.status(401).json({ error: "Invalid token" });
  }
});

app.get("/api/me", (req, res) => {
  const userId = (req.context as { userId?: string })?.userId;
  res.json({ userId });
});
```

**Example 2 — Tenant/slug from subdomain or header**  
```ts
app.use((req, res, next) => {
  req.context = req.context ?? {};
  const tenant = req.headers["x-tenant-id"] ?? req.query.tenant ?? "default";
  (req.context as Record<string, unknown>).tenantId = tenant;
  return next();
});

app.get("/api/config", (req, res) => {
  const tenantId = (req.context as { tenantId?: string })?.tenantId;
  res.json({ tenantId, features: [] });
});
```

---

## 4. bodyParser + bodyValidator (Zod)

**Example 1 — Zod schema + bodyValidator middleware**  
```ts
import { createServer, bodyParser, bodyValidator } from "uninet";
import { z } from "zod";

const app = createServer({ port: 3000 });

const createUserSchema = z.object({
  name: z.string().min(1).max(100),
  email: z.string().email(),
  role: z.enum(["user", "admin"]).optional(),
});

app.post("/api/users", (req, res) => {
  bodyValidator(createUserSchema)(req, res, () => {
    const body = req.body as z.infer<typeof createUserSchema>;
    res.status(201).json({ id: "1", ...body });
  });
});
```

**Example 2 — Route-level body + query validation**  
```ts
const updateSchema = z.object({ name: z.string().min(1).optional() });
const paginationSchema = z.object({
  page: z.coerce.number().min(1).default(1),
  limit: z.coerce.number().min(1).max(100).default(20),
});

app.post("/api/users/:id", handler, {
  body: updateSchema,
});
app.get("/api/users", listHandler, { query: paginationSchema });
// On failure: 400 with { message, errors }
```

---

## 5. cookieParser + createLogoutHandler

**Example 1 — Session cookies and logout**  
```ts
import { createServer, cookieParser, createLogoutHandler } from "uninet";

const app = createServer({ port: 3000, cookieParser: "your-secret-for-signed" });

app.post("/api/auth/login", (req, res) => {
  const body = req.body as { email: string; password: string };
  // validate, then set cookie
  res.cookie?.("session", "sess_abc123", {
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    maxAge: 7 * 24 * 60 * 60,
    path: "/",
  });
  res.json({ ok: true });
});

app.post("/auth/logout", createLogoutHandler(["session", "token"]));
```

**Example 2 — Logout with options**  
```ts
app.post("/auth/logout", createLogoutHandler({
  cookieNames: ["session", "refreshToken", "csrf"],
  path: "/",
  domain: process.env.COOKIE_DOMAIN,
}));
```

---

## 6. CORS

**Example 1 — Single origin, credentials**  
```ts
import { createServer, cors } from "uninet";

const app = createServer({
  port: 3000,
  cors: { origin: "https://app.example.com", credentials: true },
});
// Or: app.use(cors({ origin: "https://app.example.com", credentials: true }));
```

**Example 2 — Multiple origins, dynamic**  
```ts
const ALLOWED = ["https://app.example.com", "https://admin.example.com"];
app.use(cors({
  origin: (reqOrigin) => (reqOrigin && ALLOWED.includes(reqOrigin) ? reqOrigin : ALLOWED[0]),
  credentials: true,
  methods: ["GET", "POST", "PUT", "DELETE", "PATCH"],
  allowedHeaders: ["Content-Type", "Authorization", "X-Request-Id"],
}));
```

---

## 7. rateLimit

**Example 1 — Global + ignore health**  
```ts
import { createServer, rateLimit } from "uninet";

const app = createServer({ port: 3000 });
app.use(rateLimit({
  windowMs: 60_000,
  max: 100,
  ignorePaths: ["/health", "/metrics"],
}));
```

**Example 2 — Per-path and custom key**  
```ts
app.use(rateLimit({
  default: { windowMs: 60_000, max: 200 },
  paths: {
    "/api/auth/login": { windowMs: 60_000, max: 5 },
    "/api/auth/register": { windowMs: 3600_000, max: 3 },
  },
  key: (req) => req.headers["x-api-key"] ?? req.raw?.socket?.remoteAddress ?? "anonymous",
  ignorePaths: ["/health"],
}));
```

---

## 8. accessLog

**Example 1 — Short format, skip noisy paths**  
```ts
const app = createServer({
  port: 3000,
  accessLog: { format: "short", ignorePaths: ["/health", "/chat/poll"] },
});
```

**Example 2 — Custom stream / format**  
```ts
import { createServer, accessLog } from "uninet";
import * as fs from "node:fs";

const app = createServer({ port: 3000 });
app.use(accessLog({
  format: "short",
  ignorePaths: ["/health"],
  stream: fs.createWriteStream("logs/access.log", { flags: "a" }),
}));
```

---

## 9. securityHeaders

**Example 1 — Defaults with HSTS**  
```ts
const app = createServer({
  port: 3000,
  securityHeaders: { hsts: true },
});
```

**Example 2 — No HSTS (dev / behind proxy)**  
```ts
app.use(securityHeaders({
  hsts: false,
  frameOptions: "DENY",
  contentTypeOptions: "nosniff",
}));
```

---

## 10. requestId

**Example 1 — Default (X-Request-Id, UUID)**  
```ts
import { createServer, requestId } from "uninet";

const app = createServer({ port: 3000 });
app.use(requestId());
app.get("/api/orders", (req, res) => {
  console.log("RequestId:", req.requestId);
  res.json({ requestId: req.requestId, orders: [] });
});
```

**Example 2 — Custom header and generator**  
```ts
app.use(requestId({
  headerName: "X-Correlation-Id",
  generator: () => `req_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`,
}));
```

---

## 11. structuredLog

**Example 1 — JSON lines, trace in response**  
```ts
import { createServer, structuredLog } from "uninet";

const app = createServer({ port: 3000 });
app.use(structuredLog({
  useTraceIdHeader: true,
  injectResponseHeaders: true,
}));
app.get("/api/items", (req, res) => {
  // req.span / res.span: { traceId, spanId }
  res.json({ items: [] });
});
```

**Example 2 — Custom log and stream**  
```ts
app.use(structuredLog({
  useTraceIdHeader: true,
  traceIdHeader: "x-trace-id",
  log: (payload) => {
    logger.info({ ...payload, service: "api" });
  },
  stream: process.stderr,
}));
```

---

## 12. health

**Example 1 — DB readiness**  
```ts
import { createServer, health } from "uninet";
import { isConnected } from "./db.js";

const app = createServer({ port: 3000 });
app.get("/health", health({ ready: () => isConnected() }));
```

**Example 2 — Multiple checks (K8s-style)**  
```ts
app.get("/health", health({
  checks: {
    db: () => db.ping(),
    redis: () => redis.ping(),
    storage: () => checkStorage(),
  },
  timeout: 5000,
}));
// 200: { status: "ok", checks: { db: "ok", redis: "ok", storage: "ok" } }
// 503: { status: "degraded", checks: { db: "ok", redis: "timeout", ... } }
```

---

## 13. gracefulShutdown

**Example 1 — SIGTERM/SIGINT, exit on close**  
```ts
import { createServer, gracefulShutdown } from "uninet";

const app = createServer({ port: 3000 });
// ... routes
await app.listen();
gracefulShutdown(app, { onClosed: () => process.exit(0) });
```

**Example 2 — Drain timeout**  
```ts
gracefulShutdown(app, {
  signals: ["SIGTERM", "SIGINT"],
  drainTimeout: 30_000,
  onClosed: () => process.exit(0),
});
```

---

## 14. createStatic

**Example 1 — Public assets + etag**  
```ts
import { createServer, createStatic } from "uninet";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = createServer({ port: 3000 });

app.use(createStatic({
  routePrefix: "/public",
  directory: path.join(__dirname, "public"),
  etag: true,
}));
```

**Example 2 — SPA fallback (index.html)**  
```ts
app.use(createStatic({
  routePrefix: "/app",
  directory: path.join(__dirname, "dist"),
  etag: true,
  spa: true,
}));
```

---

## 15. compress

**Example 1 — Gzip for responses > 1KB**  
```ts
import { createServer, compress } from "uninet";

const app = createServer({ port: 3000 });
app.use(compress({ threshold: 1024 }));
```

**Example 2 — Higher threshold for API-only**  
```ts
app.use(compress({ threshold: 4096 }));
```

---

## 16. getStickyKey (sticky sessions)

**Example 1 — LB uses X-Session-Id**  
```ts
import { createServer, getStickyKey } from "uninet";

const app = createServer({ port: 3000, ws: true });
app.use((req, res, next) => {
  const key = getStickyKey(req, "x-session-id");
  if (key) res.setHeader("X-Session-Id", key);
  return next();
});
// Load balancer routes same key to same instance (WebSocket affinity).
```

**Example 2 — Cookie-based stickiness**  
```ts
app.use((req, res, next) => {
  const key = getStickyKey(req, "x-session-id") ?? req.cookies?.session_id;
  if (key) res.setHeader("X-Sticky-Key", key);
  return next();
});
```

---

## 17. Response helpers — sendPrepared, stream, download

**Example 1 — Hot path: sendPrepared**  
```ts
const CACHED_JSON = Buffer.from('{"ok":1}', "utf8");
app.get("/api/ping", (_req, res) => {
  res.sendPrepared?.(CACHED_JSON);
});

const CACHED_LIST = Buffer.from(JSON.stringify({ data: [] }), "utf8");
app.get("/api/cached-list", (_req, res) => {
  res.setHeader("Cache-Control", "public, max-age=60");
  res.sendPrepared?.(CACHED_LIST);
});
```

**Example 2 — Streaming and download**  
```ts
app.get("/api/stream", async (_req, res) => {
  res.setHeader("Content-Type", "application/x-ndjson");
  await res.stream((async function* () {
    for (let i = 0; i < 10; i++) {
      yield Buffer.from(JSON.stringify({ i }) + "\n");
      await new Promise((r) => setTimeout(r, 100));
    }
  })());
});

app.get("/api/export/:format", (req, res) => {
  const filePath = path.join(__dirname, "reports", `report.${req.params.format}`);
  res.download?.(filePath, "report.csv");
});
```

---

## 18. createUpload — HTTP multipart

**Example 1 — Single/multiple files**  
```ts
import { createServer, createUpload } from "uninet";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = createServer({ port: 3000 });

app.use(createUpload({
  directory: "files",
  baseDir: path.join(__dirname, "uploads"),
  fieldName: "file",
  multiple: true,
  maxCount: 5,
  sizeLimit: 10 * 1024 * 1024,
  allowedTypes: ["image", "pdf"],
  prefix: "upload",
}));

app.post("/api/upload", (req, res) => {
  const urls = req.files as string[] | undefined;
  const body = req.body as Record<string, unknown>;
  res.json({ success: true, files: urls ?? [], meta: body });
});
```

**Example 2 — Multi-field (avatar + documents)**  
```ts
app.use(createUpload({
  directory: "mixed",
  baseDir: path.join(__dirname, "uploads"),
  fields: [
    { name: "avatar", maxCount: 1 },
    { name: "documents", maxCount: 10 },
  ],
  sizeLimit: 20 * 1024 * 1024,
  allowedTypes: ["image", "pdf", "doc"],
}));

app.post("/api/profile/update", (req, res) => {
  const files = req.files as Record<string, string[]> | undefined;
  const avatar = files?.avatar?.[0];
  const docs = files?.documents ?? [];
  res.json({ avatar, documents: docs });
});
```

---

## 19. createWsFileReceiver — WebSocket file upload

**Example 1 — Chunked upload over WS**  
```ts
import { createServer, createWsFileReceiver } from "uninet";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = createServer({ port: 3000, ws: true });

const receiveFile = createWsFileReceiver({
  directory: "ws-uploads",
  baseDir: path.join(__dirname, "uploads"),
  prefix: "wsfile",
});

app.ws("/upload", {
  open(ws) {
    ws.emit("ready", {});
  },
  message(ws, data, io) {
    try {
      const p = JSON.parse(data.toString());
      receiveFile(ws, p);
    } catch {
      // ignore non-file messages
    }
  },
});
```

**Example 2 — With size limit and allowed types**  
```ts
const receiveFile = createWsFileReceiver({
  directory: "media",
  prefix: "media",
  sizeLimit: 50 * 1024 * 1024,
});
app.ws("/media-upload", {
  message(ws, data) {
    try {
      receiveFile(ws, JSON.parse(data.toString()));
    } catch {}
  },
});
```

---

## 20. WebSocket — namespaces, rooms, broadcast

**Example 1 — Chat with rooms and broadcast**  
```ts
const app = createServer({ port: 3000, ws: true });

app.ws("/chat", {
  open(ws, req, io) {
    ws.emit("welcome", { id: ws.id });
    ws.join("lobby");
  },
  message(ws, data, io) {
    const msg = JSON.parse(data.toString());
    if (msg.room) {
      io.to(msg.room).emit("message", { from: ws.id, text: msg.text });
    } else {
      io.broadcast("message", { from: ws.id, text: msg.text });
    }
  },
  close(ws) {
    // ws left rooms automatically
  },
});

// From HTTP: broadcast or send to room
app.post("/api/announce", (req, res) => {
  const io = app.getWsNamespace?.("/chat");
  io?.broadcast("announcement", (req.body as { text: string }));
  res.json({ ok: true });
});
```

**Example 2 — WS auth and volatile**  
```ts
app.ws("/notifications", {
  auth: async (req) => {
    const token = new URL(req.url ?? "", "http://x").searchParams.get("token");
    return !!token && await validateToken(token);
  },
  open(ws, req, io) {
    ws.emit("connected", { id: ws.id });
  },
  message(ws, data, io) {
    const p = JSON.parse(data.toString());
    if (p.broadcast) {
      io.broadcast("event", p.data, { volatile: true });
    } else if (p.to) {
      io.to(p.to).emit("dm", p.data, { ack: (err, d) => { /* ack */ } });
    }
  },
});
```

---

## 21. SSE

**Example 1 — Simple event stream**  
```ts
const app = createServer({ port: 3000, sse: true });

app.sse("/events", (stream, req) => {
  stream.send({ type: "connected", data: { requestId: req.requestId } });
  const id = setInterval(() => {
    stream.send({ type: "ping", data: { ts: Date.now() } });
  }, 30_000);
  req.raw.on("close", () => clearInterval(id));
});
```

**Example 2 — Server-sent with retry and comments**  
```ts
app.sse("/live", (stream) => {
  stream.comment("Live updates");
  stream.send({ type: "init", retry: 5000 });
  let seq = 0;
  const t = setInterval(() => {
    stream.send({ type: "tick", id: String(++seq), data: { ts: Date.now() } });
  }, 1000);
  stream.close = () => clearInterval(t);
});
```

---

## 22. Error handling

**Example 1 — createError and res.error**  
```ts
import { createServer, createError, isHttpError, formatError } from "uninet";

const app = createServer({ port: 3000 });

app.get("/api/users/:id", (req, res) => {
  const user = findUser(req.params.id);
  if (!user) throw createError(404, "User not found", "USER_NOT_FOUND");
  res.json(user);
});

// In handlers: catch and send
app.get("/api/orders/:id", async (req, res) => {
  try {
    const order = await getOrder(req.params.id);
    if (!order) throw createError(404, "Order not found");
    res.json(order);
  } catch (err) {
    if (isHttpError(err)) {
      res.status(err.statusCode).json({ error: err.message, code: err.code });
      return;
    }
    res.error(err);
  }
});
```

**Example 2 — formatError for logging**  
```ts
import { formatError } from "uninet";

app.get("/api/data", async (req, res) => {
  try {
    const data = await fetchData();
    res.json(data);
  } catch (err) {
    const formatted = formatError(err);
    logger.error({ err: formatted, path: req.path, requestId: req.requestId });
    res.error(err);
  }
});
```

---

## 23. Stream body (streamBody route option)

**Example 1 — Raw upload stream**  
```ts
import { createServer } from "uninet";
import { streamToFile } from "uninet";

app.post("/api/ingest", async (req, res) => {
  const stream = req.bodyStream ?? req.raw;
  const path = await streamToFile(stream, "./uploads/ingest.dat");
  res.json({ path });
}, { streamBody: true });
```

**Example 2 — Forward stream to storage**  
```ts
app.post("/api/pipe", (req, res, next) => {
  if (!req.bodyStream) return next();
  const dest = createWriteStream("./data/pipe.bin");
  req.bodyStream.pipe(dest);
  dest.on("finish", () => res.status(201).json({ ok: true }));
  dest.on("error", (e) => res.error(e));
}, { streamBody: true });
```

---

## 24. app.upload (unified upload helper)

**Example 1 — POST + optional static serve**  
```ts
app.upload("/api/upload", {
  directory: "assets",
  fieldName: "file",
  multiple: true,
  maxCount: 10,
  allowedTypes: ["image", "pdf"],
  sizeLimit: 15 * 1024 * 1024,
  handler: (req, res) => {
    const urls = req.files as string[] | undefined;
    res.json({ uploaded: urls ?? [] });
  },
});
```

**Example 2 — With wsPath for WS upload on same app**  
```ts
app.upload("/api/files", {
  directory: "files",
  handler: (req, res) => res.json({ files: req.files }),
  wsPath: "/ws/files",
});
```

---

Yeh document uninet server ke saare major features ko cover karta hai; har feature ke liye kam-az-kam 2 production-style examples diye gaye hain.
