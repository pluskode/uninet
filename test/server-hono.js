import { Hono } from "hono";
import { serve } from "@hono/node-server";
import { z } from "zod";
import os from "node:os";

const port = parseInt(process.argv[2] || "3000", 10);
const app = new Hono();

// Seed data
const db = [
  { id: 1, name: "Premium Laptop", price: 1299.99, category: "electronics" },
  { id: 2, name: "Wireless Headphones", price: 199.99, category: "electronics" },
  { id: 3, name: "Ergonomic Office Chair", price: 349.50, category: "furniture" },
  { id: 4, name: "Mechanical Keyboard", price: 89.99, category: "electronics" },
  { id: 5, name: "Standing Desk", price: 499.00, category: "furniture" },
];

let requestCount = 0;
app.use("*", async (c, next) => {
  requestCount++;
  const traceId = `tr-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
  c.res.headers.set("X-Trace-Id", traceId);
  await next();
  c.header("X-Trace-Id", traceId); // ensure it is on final response headers
});

const querySchema = z.object({
  category: z.string().optional(),
  limit: z.preprocess((val) => parseInt(val || "5", 10), z.number().int().positive().default(5)).optional(),
});

const bodySchema = z.object({
  name: z.string().min(3),
  price: z.number().positive(),
  category: z.string().min(1),
});

app.get("/api/items", async (c) => {
  const query = c.req.query();
  const parseResult = querySchema.safeParse(query);
  if (!parseResult.success) {
    return c.json({
      message: "Validation failed",
      errors: parseResult.error.issues,
    }, 400);
  }
  const q = parseResult.data || {};
  const limit = q.limit !== undefined ? q.limit : 5;
  const category = q.category;

  let filtered = db;
  if (category) {
    filtered = filtered.filter((item) => item.category.toLowerCase() === category.toLowerCase());
  }
  return c.json({
    success: true,
    data: filtered.slice(0, limit),
    count: filtered.length,
    limit,
  });
});

app.get("/api/items/:id", async (c) => {
  const id = parseInt(c.req.param("id"), 10);
  const item = db.find((i) => i.id === id);
  if (!item) {
    return c.json({ success: false, error: "Item not found" }, 404);
  }
  return c.json({ success: true, data: item });
});

app.post("/api/items", async (c) => {
  let body;
  try {
    body = await c.req.json();
  } catch {
    body = {};
  }
  const parseResult = bodySchema.safeParse(body);
  if (!parseResult.success) {
    return c.json({
      message: "Validation failed",
      errors: parseResult.error.issues,
    }, 400);
  }
  const newItem = {
    id: db.length + 1,
    name: parseResult.data.name,
    price: parseResult.data.price,
    category: parseResult.data.category,
  };
  db.push(newItem);
  return c.json({ success: true, data: newItem }, 201);
});

app.get("/api/stream", async (c) => {
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    start(controller) {
      let counter = 0;
      const interval = setInterval(() => {
        counter++;
        const memory = process.memoryUsage();
        const stats = {
          tick: counter,
          uptime: process.uptime(),
          freeMemMB: Math.round(os.freemem() / (1024 * 1024)),
          heapUsedMB: Math.round(memory.heapUsed / (1024 * 1024)),
          totalRequests: requestCount,
        };
        controller.enqueue(encoder.encode(`event: stats\ndata: ${JSON.stringify(stats)}\n\n`));
        if (counter >= 10) {
          clearInterval(interval);
          controller.close();
        }
      }, 500);
    }
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      "Connection": "keep-alive",
    },
  });
});

serve({
  fetch: app.fetch,
  port,
}, (info) => {
  console.log(`Server is running successfully on port ${info.port}`);
});
