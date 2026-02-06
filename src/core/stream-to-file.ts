/**
 * Stream request body to file — for large uploads without buffering in memory.
 * Use with streamBody: true route option.
 */

import * as fs from "node:fs";
import { pipeline } from "node:stream/promises";
import type { IncomingMessage } from "node:http";

/**
 * Pipe request body stream to a file. Use with app.post("/upload", handler, { streamBody: true }).
 * @param stream - req.bodyStream or req.raw (IncomingMessage)
 * @param filePath - Destination file path
 */
export async function streamToFile(
  stream: IncomingMessage | NodeJS.ReadableStream,
  filePath: string
): Promise<void> {
  const writeStream = fs.createWriteStream(filePath);
  await pipeline(stream as NodeJS.ReadableStream, writeStream);
}
