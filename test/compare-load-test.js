import { spawn } from "node:child_process";
import autocannon from "autocannon";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function runServer(type, port) {
  let file, args;
  if (type === "uninet-uws") {
    file = "server.js";
    args = ["uws", String(port)];
  } else if (type === "uninet-node") {
    file = "server.js";
    args = ["node", String(port)];
  } else if (type === "fastify") {
    file = "server-fastify.js";
    args = [String(port)];
  } else if (type === "hono") {
    file = "server-hono.js";
    args = [String(port)];
  }

  console.log(`\n--- Starting server ${type} on port ${port} ---`);
  const child = spawn("node", [file, ...args], {
    stdio: ["ignore", "pipe", "pipe"],
  });

  let started = false;
  let exitCode = null;
  let crashed = false;

  child.on("exit", (code) => {
    exitCode = code;
    if (code !== null && code !== 0) {
      crashed = true;
      console.log(`[Server Process] Exited unexpectedly with code: ${code}`);
    }
  });

  child.stdout.on("data", (data) => {
    const str = data.toString();
    if (str.includes("Server is running successfully")) {
      started = true;
    }
  });

  child.stderr.on("data", (data) => {
    console.error(`[Server stderr] ${data.toString().trim()}`);
  });

  for (let i = 0; i < 50; i++) {
    if (started) break;
    if (exitCode !== null) break;
    await sleep(100);
  }

  if (!started || exitCode !== null) {
    throw new Error(`Server failed to start or exited immediately. Exit code: ${exitCode}`);
  }

  return {
    child,
    hasCrashed: () => crashed,
  };
}

async function runAutocannonRound(round, port) {
  console.log(`Running Autocannon Round ${round}...`);
  const result = await autocannon({
    url: `http://127.0.0.1:${port}/api/items?limit=2`,
    connections: 1000,
    pipelining: 5,
    duration: 10,
  });

  return {
    round,
    requests: result.requests.sent,
    throughput: result.throughput.average,
    avgLatency: result.latency.average,
    errors: result.errors,
    timeouts: result.timeouts,
    non2xx: result.non2xx,
  };
}

async function main() {
  const types = ["uninet-uws", "uninet-node", "fastify", "hono"];
  const port = 6000;
  const results = {};

  for (const type of types) {
    results[type] = [];
    console.log(`\n=============================================`);
    console.log(`STARTING COMPARISON FOR: ${type.toUpperCase()}`);
    console.log(`=============================================`);

    for (let round = 1; round <= 3; round++) {
      let serverInfo;
      try {
        serverInfo = await runServer(type, port);
        await sleep(500);

        const stats = await runAutocannonRound(round, port);
        
        if (serverInfo.hasCrashed()) {
          console.log(`❌ Server crashed during load test Round ${round}!`);
          stats.crashed = true;
        } else {
          stats.crashed = false;
        }

        results[type].push(stats);
      } catch (err) {
        console.error(`Error in Round ${round}:`, err);
        results[type].push({ round, error: err.message, crashed: true });
      } finally {
        if (serverInfo && serverInfo.child) {
          serverInfo.child.kill("SIGKILL");
          await sleep(500);
        }
      }
    }
  }

  console.log("\n==========================================================================================");
  console.log("                           UNIFIED BENCHMARK COMPARISON                                    ");
  console.log("==========================================================================================");
  
  for (const type of types) {
    console.log(`\nFramework/Engine: ${type.toUpperCase()}`);
    console.log("--------------------------------------------------------------------------------------------------");
    console.log("Round | Requests Sent | Avg Throughput (B/s) | Avg Latency (ms) | Connection Errors | Crashed");
    console.log("--------------------------------------------------------------------------------------------------");
    for (const res of results[type]) {
      if (res.error) {
        console.log(`${res.round}     | ERROR: ${res.error.padEnd(75)} | Yes`);
      } else {
        const reqs = String(res.requests).padStart(13);
        const tp = String(Math.round(res.throughput)).padStart(20);
        const lat = String(res.avgLatency.toFixed(2)).padStart(16);
        const errs = String(res.errors).padStart(17);
        const crashed = res.crashed ? "YES" : "NO";
        console.log(`${res.round.toString().padEnd(5)} | ${reqs} | ${tp} | ${lat} | ${errs} | ${crashed}`);
      }
    }
  }
}

main().catch(console.error);
