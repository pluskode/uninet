# 07 — `res.stream()` ignores backpressure

## What
`ResponseContext.stream(iterable)` writes chunks with `res.write(buf)` and never checks the return value, so large streams can build unbounded backpressure or lose data on the uWS engine.

## Why
`src/engine/uws-bridge.ts`, `stream`:

```ts
async stream(iterable) {
  res.writeStatus(statusLine(statusCode));
  res.writeHeader("Transfer-Encoding", "chunked");
  res.writeHeader("Content-Type", "text/plain; charset=utf-8");
  headersSent = true;
  for await (const chunk of iterable) {
    const buf = typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk;
    res.write(buf);          // return value (backpressure) ignored
  }
  res.end();
  emitFinish();
}
```

uWS `write()` returns `false` when backpressure has built up; the correct pattern is to use `tryEnd` / `onWritable` or at minimum respect `getBufferedAmount()`. Also status/headers are written **outside** `res.cork(...)`, which defeats corking and emits multiple TLS/TCP frames.

## Fix
- Cork the status + header writes.
- Respect backpressure: after each `res.write(buf)`, if it returns `false`, wait for the stream to drain using a promise wrapping `res.onWritable` before continuing the `for await` loop.
- Convert each chunk to `Buffer` once.
- Only call `res.end()` + `emitFinish()` after the iterable is exhausted (and not aborted).
