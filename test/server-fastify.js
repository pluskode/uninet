import Fastify from "fastify";
import { z } from "zod";
import os from "node:os";

const port = parseInt(process.argv[2] || "3000", 10);
const fastify = Fastify({ logger: false });

// Seed data
const db = [
  { id: 1, name: "Premium Laptop", price: 1299.99, category: "electronics" },
  { id: 2, name: "Wireless Headphones", price: 199.99, category: "electronics" },
  { id: 3, name: "Ergonomic Office Chair", price: 349.50, category: "furniture" },
  { id: 4, name: "Mechanical Keyboard", price: 89.99, category: "electronics" },
  { id: 5, name: "Standing Desk", price: 499.00, category: "furniture" },
];

let requestCount = 0;
fastify.addHook("onRequest", async (request, reply) => {
  requestCount++;
  const traceId = `tr-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
  reply.header("X-Trace-Id", traceId);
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

fastify.get("/api/items", async (request, reply) => {
  const parseResult = querySchema.safeParse(request.query);
  if (!parseResult.success) {
    return reply.status(400).send({
      message: "Validation failed",
      errors: parseResult.error.issues,
    });
  }
  const q = parseResult.data || {};
  const limit = q.limit !== undefined ? q.limit : 5;
  const category = q.category;

  let filtered = db;
  if (category) {
    filtered = filtered.filter((item) => item.category.toLowerCase() === category.toLowerCase());
  }
  return {
    success: true,
    data: filtered.slice(0, limit),
    count: filtered.length,
    limit,
  };
});

fastify.get("/api/items/:id", async (request, reply) => {
  const id = parseInt(request.params.id, 10);
  const item = db.find((i) => i.id === id);
  if (!item) {
    return reply.status(404).send({ success: false, error: "Item not found" });
  }
  return { success: true, data: item };
});

fastify.post("/api/items", async (request, reply) => {
  const parseResult = bodySchema.safeParse(request.body);
  if (!parseResult.success) {
    return reply.status(400).send({
      message: "Validation failed",
      errors: parseResult.error.issues,
    });
  }
  const newItem = {
    id: db.length + 1,
    name: parseResult.data.name,
    price: parseResult.data.price,
    category: parseResult.data.category,
  };
  db.push(newItem);
  return reply.status(201).send({ success: true, data: newItem });
});

fastify.get("/api/stream", (request, reply) => {
  reply.raw.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache",
    "Connection": "keep-alive",
  });

  let counter = 0;
  const interval = setInterval(() => {
    counter++;
    const memory = process.memoryUsage();
    reply.raw.write(
      `event: stats\ndata: ${JSON.stringify({
        tick: counter,
        uptime: process.uptime(),
        freeMemMB: Math.round(os.freemem() / (1024 * 1024)),
        heapUsedMB: Math.round(memory.heapUsed / (1024 * 1024)),
        totalRequests: requestCount,
      })}\n\n`
    );

    if (counter >= 10) {
      clearInterval(interval);
      reply.raw.end();
    }
  }, 500);

  request.raw.on("close", () => {
    clearInterval(interval);
  });
});

fastify.listen({ port, host: "127.0.0.1" }, (err) => {
  if (err) {
    console.error(err);
    process.exit(1);
  }
  console.log(`Server is running successfully on port ${port}`);
});
