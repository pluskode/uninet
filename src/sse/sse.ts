/**
 * SSE: text/event-stream stream helper.
 * Zero deps; uses Node streams.
 */

import type { ServerResponse } from "node:http";
import type { SseStream, SseEvent } from "../types.js";

const CRLF = "\r\n";

export function createSseStream(raw: ServerResponse): SseStream {
  raw.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });
  return {
    send(event: SseEvent) {
      if (event.type) raw.write(`event: ${event.type}${CRLF}`);
      if (event.id != null) raw.write(`id: ${String(event.id)}${CRLF}`);
      if (event.retry != null) raw.write(`retry: ${event.retry}${CRLF}`);
      const data =
        typeof event.data === "object" ? JSON.stringify(event.data) : String(event.data ?? "");
      if (data) {
        for (const line of data.split("\n")) {
          raw.write(`data: ${line}${CRLF}`);
        }
      }
      raw.write(CRLF);
    },
    comment(data: string) {
      raw.write(`: ${data}${CRLF}`);
    },
    close() {
      raw.end();
    },
  };
}
