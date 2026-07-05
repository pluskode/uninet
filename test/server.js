import { createServer } from "uninet";
import { z } from "zod";
import os from "node:os";

const engine = process.argv[2] === "node" ? "node" : "uws";
const port = parseInt(process.argv[3] || "3000", 10);

console.log(`Starting complex server with engine: ${engine} on port: ${port}`);

const app = createServer({
  engine,
  port,
  host: "127.0.0.1",
  cors: true,
  bodyParser: true,
  cookieParser: true,
  maxBodySize: 10 * 1024 * 1024,
});

// Custom tracing/logging middleware
let requestCount = 0;
app.use((req, res, next) => {
  requestCount++;
  const traceId = `tr-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
  res.setHeader("X-Trace-Id", traceId);
  return next();
});

// Seed data
const db = [
  { id: 1, name: "Premium Laptop", price: 1299.99, category: "electronics" },
  { id: 2, name: "Wireless Headphones", price: 199.99, category: "electronics" },
  { id: 3, name: "Ergonomic Office Chair", price: 349.50, category: "furniture" },
  { id: 4, name: "Mechanical Keyboard", price: 89.99, category: "electronics" },
  { id: 5, name: "Standing Desk", price: 499.00, category: "furniture" },
];

// Zod validation schemas
const querySchema = z.object({
  category: z.string().optional(),
  limit: z.preprocess((val) => parseInt(val, 10), z.number().int().positive().default(5)).optional(),
});

const bodySchema = z.object({
  name: z.string().min(3, "Name must be at least 3 characters"),
  price: z.number().positive("Price must be positive"),
  category: z.string().min(1, "Category is required"),
});

// GET /api/items: filters and paginates items (validated query)
app.get(
  "/api/items",
  (req, res) => {
    // req.query is validated and parsed by querySchema if supplied
    const q = req.query || {};
    const limit = q.limit !== undefined ? q.limit : 5;
    const category = q.category;

    let filtered = db;
    if (category) {
      filtered = filtered.filter((item) => item.category.toLowerCase() === category.toLowerCase());
    }

    res.json({
      success: true,
      data: filtered.slice(0, limit),
      count: filtered.length,
      limit,
    });
  },
  { query: querySchema }
);

// GET /api/items/:id: matches single item route with route parameter
app.get("/api/items/:id", (req, res) => {
  const id = parseInt(req.params.id, 10);
  const item = db.find((i) => i.id === id);

  if (!item) {
    return res.status(404).json({ success: false, error: "Item not found" });
  }

  res.json({ success: true, data: item });
});

// POST /api/items: inserts a new item after body validation
app.post(
  "/api/items",
  (req, res) => {
    const newItem = {
      id: db.length + 1,
      name: req.body.name,
      price: req.body.price,
      category: req.body.category,
    };
    db.push(newItem);
    res.status(201).json({ success: true, data: newItem });
  },
  { body: bodySchema }
);

// GET /api/stream: Server-Sent Events showing resource utilization and request counts
app.sse("/api/stream", (stream) => {
  let counter = 0;
  const interval = setInterval(() => {
    counter++;
    const memory = process.memoryUsage();
    stream.send({
      type: "stats",
      data: {
        tick: counter,
        uptime: process.uptime(),
        freeMemMB: Math.round(os.freemem() / (1024 * 1024)),
        heapUsedMB: Math.round(memory.heapUsed / (1024 * 1024)),
        totalRequests: requestCount,
      },
    });

    if (counter >= 10) {
      clearInterval(interval);
      stream.close();
    }
  }, 500);
});

app.listen()
  .then(() => {
    console.log(`Server is running successfully on port ${port}`);
  })
  .catch((err) => {
    console.error("Failed to start server:", err);
    process.exit(1);
  });
