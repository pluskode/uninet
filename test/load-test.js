import { spawn } from "node:child_process";
import autocannon from "autocannon";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function runServer(engine, port) {
  console.log(`\n--- Starting server with engine: ${engine} on port ${port} ---`);
  const child = spawn("node", ["server.js", engine, String(port)], {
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
    // console.log(`[Server stdout] ${str.trim()}`);
    if (str.includes("Server is running successfully")) {
      started = true;
    }
  });

  child.stderr.on("data", (data) => {
    console.error(`[Server stderr] ${data.toString().trim()}`);
  });

  // Wait for server to be ready (up to 5s)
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
    getExitCode: () => exitCode,
  };
}

async function runAutocannonRound(round, port) {
  console.log(`Running Autocannon Round ${round}...`);
  const result = await autocannon({
    url: `http://127.0.0.1:${port}/json`,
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
  const engines = ["uws", "node"];
  const port = 4000;
  const results = {};

  for (const engine of engines) {
    results[engine] = [];
    console.log(`\n=============================================`);
    console.log(`STARTING LOAD TEST FOR ENGINE: ${engine.toUpperCase()}`);
    console.log(`=============================================`);

    for (let round = 1; round <= 3; round++) {
      let serverInfo;
      try {
        serverInfo = await runServer(engine, port);
        
        // Wait a bit before hitting the server
        await sleep(500);

        const stats = await runAutocannonRound(round, port);
        
        // Check if server crashed during the run
        if (serverInfo.hasCrashed()) {
          console.log(`❌ Server crashed during load test Round ${round}!`);
          stats.crashed = true;
        } else {
          stats.crashed = false;
        }

        results[engine].push(stats);
      } catch (err) {
        console.error(`Error in Round ${round}:`, err);
        results[engine].push({ round, error: err.message, crashed: true });
      } finally {
        if (serverInfo && serverInfo.child) {
          // Kill the process
          serverInfo.child.kill("SIGKILL");
          await sleep(500);
        }
      }
    }
  }

  // Print Comparison Table
  console.log("\n=======================================================");
  console.log("                LOAD TEST RESULTS SUMMARY              ");
  console.log("=======================================================");
  
  for (const engine of engines) {
    console.log(`\nEngine: ${engine.toUpperCase()}`);
    console.log("--------------------------------------------------------------------------------------------------");
    console.log("Round | Requests Sent | Avg Throughput (B/s) | Avg Latency (ms) | Connection Errors | Crashed");
    console.log("--------------------------------------------------------------------------------------------------");
    for (const res of results[engine]) {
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
