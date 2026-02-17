# uninet — WebSockets: Examples (updated)

**Simple `io` API** — `createServer({ ws: true })` se default namespace ready; koi `app.ws()` endpoint mat banao. Sirf **`import { io } from "uninet"`** karke use karo.

Client connect karta hai **path `"/"`** pe (e.g. `ws://host/`). Recovery / HTTP fallback: **GET `/poll`**, **POST `/emit`**.

---

# Part 1 — Simple io API (default namespace)

## 1. Setup aur io.on("connection")

**Example 1 — Minimal**  
```ts
import { createServer, io } from "uninet";

const app = createServer({ port: 3000, ws: true });

io.on("connection", (socket) => {
  socket.emit("welcome", { id: socket.id });
  socket.join("lobby");

  socket.on("message", (data) => {
    io.broadcast("message", { from: socket.id, ...(data as object) });
  });

  socket.on("disconnect", () => {
    io.broadcast("user_left", { id: socket.id });
  });
});

await app.listen();
```

**Example 2 — Room-based chat**  
```ts
io.on("connection", (socket) => {
  socket.emit("welcome", { id: socket.id });

  socket.on("join_room", (data) => {
    const roomId = (data as { roomId?: string })?.roomId;
    if (roomId) socket.join(roomId);
  });
  socket.on("leave_room", (data) => {
    const roomId = (data as { roomId?: string })?.roomId;
    if (roomId) socket.leave(roomId);
  });
  socket.on("say", (data) => {
    const d = data as { roomId: string; text: string };
    if (d.roomId) io.to(d.roomId).emit("message", { from: socket.id, text: d.text });
  });
});
```

---

## 2. io.emit(req, event, data) — current user ko

HTTP handler me **current request wale user** ke socket ko bhejna. `req.socketId` app/middleware set karta hai; socket na ho to **skip (no error)**.

**Example 1 — Order create par notify**  
```ts
import { io } from "uninet";

app.post("/api/orders", async (req, res) => {
  const order = await createOrder(req.body);
  res.status(201).json(order);
  io.emit(req, "order_created", order);
});
```

**Example 2 — req.socketId set karna (connection pe)**  
```ts
const socketIdByUserId = new Map<string, string>();

io.on("connection", (socket) => {
  const userId = getUserIdFromQuery(socket); // apna helper
  if (userId) socketIdByUserId.set(userId, socket.id);
  socket.on("disconnect", () => {
    for (const [uid, sid] of socketIdByUserId)
      if (sid === socket.id) { socketIdByUserId.delete(uid); break; }
  });
});

// Middleware: req.socketId set karo session/user se
app.use((req, res, next) => {
  const userId = (req.context as { userId?: string })?.userId;
  if (userId) req.socketId = socketIdByUserId.get(userId);
  next();
});
```

---

## 3. io.broadcast / io.broadcastExcept

**Example 1 — Sabko bhejo**  
```ts
app.post("/api/announce", (req, res) => {
  io.broadcast("announcement", req.body);
  res.status(204).end();
});
```

**Example 2 — Sabko except current user (chat)**  
```ts
io.on("connection", (socket) => {
  socket.on("message", (data) => {
    io.broadcastExcept(socket.id, "message", { from: socket.id, ...(data as object) });
  });
});
// ya req use karke: io.broadcastExcept(req, "message", data);
```

---

## 4. io.to(socketId).emit / io.to(roomId).emit / io.to([ids]).emit

**Example 1 — Ek socket ko (DM)**  
```ts
app.post("/api/admin/notify", (req, res) => {
  const { socketId, message } = req.body as { socketId: string; message: string };
  io.to(socketId).emit("dm", { message });
  res.status(204).end();
});
```

**Example 2 — Room ko**  
```ts
io.to(roomId).emit("room_message", { text: "Hi room" });
```

**Example 3 — Multiple sockets**  
```ts
io.to([id1, id2, id3]).emit("alert", { text: "Update available" });
```

---

## 5. io.has, io.join, io.leave, io.rooms, io.socketIds, io.count

**Example 1 — HTTP se room me add / stats**  
```ts
app.post("/api/join-channel", (req, res) => {
  const socketId = req.socketId;
  const roomId = (req.body as { roomId?: string })?.roomId;
  if (socketId && roomId) io.join(socketId, roomId);
  res.status(204).end();
});

app.get("/api/online", (_req, res) => {
  res.json({ count: io.count(), socketIds: io.socketIds() });
});
```

**Example 2 — Leave aur rooms list**  
```ts
io.leave(socketId, roomId);
const list = io.rooms(socketId);
if (io.has(socketId)) io.to(socketId).emit("ping", {});
```

---

## 6. Recovery, heartbeat, HTTP fallback (default path "/")

- **Recovery:** `createServer({ ws: true, recoveryBufferSize: 100 })`. Client reconnect par `{ type: "_recover", lastEventId: "<id>" }` bhele.
- **Heartbeat:** `pingInterval: 25_000` (default); `0` = off.
- **HTTP fallback:** **GET `/poll?lastEventId=`** — missed events; **POST `/emit`** — body `{ type, data }` = broadcast.

```ts
// Client (no WS): fetch(origin + "/poll?lastEventId=" + lastId)
// Client (emit): fetch(origin + "/emit", { method: "POST", body: JSON.stringify({ type: "x", data: {} }) })
```

---

# Part 2 — Custom path / multiple namespaces (app.ws)

Jab **alag path** chahiye (e.g. `/chat`, `/admin`) ya **auth / custom handlers** chahiye, tab **`app.ws(path, handlers)`** use karo. Us case me **`app.getWsNamespace(path)`** se io jaisa namespace milega.

## 7. app.ws(path, { open, message, close, auth })

**Example 1 — Custom path**  
```ts
const app = createServer({ port: 3000, ws: true });

app.ws("/chat", {
  open(ws, req, io) {
    ws.emit("welcome", { id: ws.id });
    ws.join("lobby");
    io.broadcast("user_joined", { id: ws.id });
  },
  message(ws, data, io) {
    const msg = JSON.parse(data.toString());
    io.broadcast("message", { from: ws.id, text: msg.text });
  },
  close(ws) {
    const io = app.getWsNamespace?.("/chat");
    io?.broadcast("user_left", { id: ws.id });
  },
});
```

**Example 2 — Auth**  
```ts
app.ws("/secure", {
  auth: async (req) => {
    const token = new URL(req.url ?? "", "http://x").searchParams.get("token");
    return !!token && (await validateToken(token));
  },
  open(ws) {
    ws.emit("authenticated", { id: ws.id });
  },
  message() {},
});
```

---

## 8. Multiple namespaces — app.getWsNamespace(path)

**Example**  
```ts
app.ws("/chat", { ... });
app.ws("/admin", { auth: (req) => checkAdmin(req), ... });

app.get("/api/stats", (_req, res) => {
  const chat = app.getWsNamespace?.("/chat");
  const admin = app.getWsNamespace?.("/admin");
  res.json({ chat: chat?.count() ?? 0, admin: admin?.count() ?? 0 });
});
```

---

## 9. Volatile, ack (namespace API)

**Volatile** — recovery me store nahi:  
`io.broadcast("typing", { id: socket.id }, { volatile: true });`  
(Namespace pe directly: `ns.broadcast("typing", data, { volatile: true })`.)

**Ack** — client reply par callback:  
`io.to(socketId).emit("question", data, { ack: (err, data) => { ... } });`

---

Yeh document **simple io API** (default namespace, path `"/"`) aur **app.ws()** (custom path / multiple namespaces) dono ko cover karta hai.
