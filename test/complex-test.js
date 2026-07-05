import { spawn } from "node:child_process";
import { TextDecoder } from "node:util";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function runTestOnEngine(engine, port) {
  console.log(`\n=============================================`);
  console.log(`RUNNING COMPLEX API TESTS FOR ENGINE: ${engine.toUpperCase()}`);
  console.log(`=============================================`);

  const child = spawn("node", ["server.js", engine, String(port)], {
    stdio: ["ignore", "pipe", "pipe"],
  });

  let started = false;
  let serverOutput = "";

  child.stdout.on("data", (data) => {
    serverOutput += data.toString();
    if (serverOutput.includes("Server is running successfully")) {
      started = true;
    }
  });

  child.stderr.on("data", (data) => {
    console.error(`[Server stderr] ${data.toString()}`);
  });

  for (let i = 0; i < 50; i++) {
    if (started) break;
    await sleep(100);
  }

  if (!started) {
    child.kill("SIGKILL");
    throw new Error(`Server failed to start on port ${port}`);
  }

  const baseUrl = `http://127.0.0.1:${port}`;
  let passed = true;

  const assert = (condition, message) => {
    if (condition) {
      console.log(`✅ Passed: ${message}`);
    } else {
      console.error(`❌ Failed: ${message}`);
      passed = false;
    }
  };

  try {
    // 1. GET /api/items (Valid query limit=2)
    console.log("\n--- Test 1: GET /api/items with limit query parameter ---");
    const res1 = await fetch(`${baseUrl}/api/items?limit=2`);
    assert(res1.status === 200, "Response status is 200");
    assert(res1.headers.has("X-Trace-Id"), "Response has X-Trace-Id header");
    
    const body1 = await res1.json();
    assert(body1.success === true, "success field is true");
    assert(body1.data.length === 2, "Returned exactly 2 items");
    assert(body1.data[0].name === "Premium Laptop", "First item matches seed data");

    // 2. GET /api/items (Invalid query type)
    console.log("\n--- Test 2: GET /api/items with invalid query parameter validation ---");
    const res2 = await fetch(`${baseUrl}/api/items?limit=-5`);
    assert(res2.status === 400, "Response status is 400 (Validation Failure)");
    const body2 = await res2.json();
    assert(body2.message === "Validation failed", "Error message indicates validation failed");

    // 3. GET /api/items/:id (Param route matching)
    console.log("\n--- Test 3: GET /api/items/:id matching parameter ---");
    const res3 = await fetch(`${baseUrl}/api/items/3`);
    assert(res3.status === 200, "Response status is 200");
    const body3 = await res3.json();
    assert(body3.success === true, "success field is true");
    assert(body3.data.name === "Ergonomic Office Chair", "Correct item returned for ID 3");

    // 4. GET /api/items/:id (Not Found case)
    console.log("\n--- Test 4: GET /api/items/:id for non-existent item ---");
    const res4 = await fetch(`${baseUrl}/api/items/999`);
    assert(res4.status === 404, "Response status is 404");
    const body4 = await res4.json();
    assert(body4.success === false, "success field is false");

    // 5. POST /api/items (Valid creation)
    console.log("\n--- Test 5: POST /api/items with valid body ---");
    const res5 = await fetch(`${baseUrl}/api/items`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Mechanical Pencil",
        price: 4.99,
        category: "stationery",
      }),
    });
    assert(res5.status === 201, "Response status is 201 Created");
    const body5 = await res5.json();
    assert(body5.success === true, "success field is true");
    assert(body5.data.id === 6, "New item got auto-incremented ID");

    // 6. POST /api/items (Invalid body schema validation)
    console.log("\n--- Test 6: POST /api/items with invalid body schema ---");
    const res6 = await fetch(`${baseUrl}/api/items`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Ab", // too short
        price: -10, // negative price
        category: "", // empty
      }),
    });
    assert(res6.status === 400, "Response status is 400 Bad Request");
    const body6 = await res6.json();
    assert(body6.message === "Validation failed", "Validation failure reported");
    assert(body6.errors.length >= 3, "All validation errors are captured");

    // 7. GET /api/stream (SSE Stream test)
    console.log("\n--- Test 7: GET /api/stream consuming SSE stream ---");
    const res7 = await fetch(`${baseUrl}/api/stream`);
    assert(res7.status === 200, "SSE status is 200");
    assert(res7.headers.get("content-type") === "text/event-stream", "Content-Type is text/event-stream");

    const reader = res7.body.getReader();
    const decoder = new TextDecoder();
    let ticksReceived = 0;
    
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const text = decoder.decode(value);
      if (text.includes("event: stats") || text.includes("data: {")) {
        ticksReceived++;
        if (ticksReceived === 1) {
          // Check that first chunk contains stats fields
          assert(text.includes("totalRequests"), "Stats data contains totalRequests field");
        }
      }
    }
    assert(ticksReceived >= 5, "Received at least 5 streaming updates");

  } catch (err) {
    console.error("Test execution failed with error:", err);
    passed = false;
  } finally {
    child.kill("SIGKILL");
    await sleep(500);
  }

  if (passed) {
    console.log(`\n🎉 ALL TESTS PASSED FOR ENGINE: ${engine.toUpperCase()}`);
  } else {
    console.error(`\n❌ SOME TESTS FAILED FOR ENGINE: ${engine.toUpperCase()}`);
    throw new Error(`Tests failed on engine: ${engine}`);
  }
}

async function main() {
  try {
    await runTestOnEngine("uws", 4500);
    await runTestOnEngine("node", 4600);
    console.log("\n=============================================");
    console.log("🎉 SUCCESS: All tests passed on both engines!");
    console.log("=============================================");
  } catch (err) {
    console.error("\n❌ Failure during functional tests:", err.message);
    process.exit(1);
  }
}

main();
