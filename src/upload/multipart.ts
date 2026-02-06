/**
 * Dependency-free multipart/form-data parser.
 * Pure Node (Buffer, no multer); minimal allocations for throughput.
 */

export interface Part {
  name: string;
  filename?: string;
  mimetype: string;
  data: Buffer;
}

const CRLF = Buffer.from("\r\n");
const DASH = 0x2d;
const LF = 0x0a;

function getBoundary(contentType: string): string | null {
  const i = contentType.indexOf("boundary=");
  if (i === -1) return null;
  const start = i + 9;
  let end = start;
  const q = contentType.charCodeAt(start) === 34;
  if (q) {
    end = contentType.indexOf('"', start + 1);
    return end === -1 ? null : contentType.slice(start + 1, end).trim();
  }
  while (end < contentType.length) {
    const c = contentType.charCodeAt(end);
    if (c === 32 || c === 59 || c === LF) break;
    end++;
  }
  return contentType.slice(start, end).trim();
}

function parseDisposition(header: string): { name?: string; filename?: string } {
  const out: { name?: string; filename?: string } = {};
  const nameMatch = header.match(/name="([^"]*)"/);
  if (nameMatch) out.name = nameMatch[1];
  const filenameMatch = header.match(/filename="([^"]*)"/);
  if (filenameMatch) out.filename = filenameMatch[1];
  return out;
}

function parseContentType(line: string): string {
  const i = line.indexOf(":");
  if (i === -1) return "application/octet-stream";
  return line.slice(i + 1).trim().split(";")[0].trim() || "application/octet-stream";
}

export function parseMultipart(buffer: Buffer, contentType: string): Part[] {
  const boundary = getBoundary(contentType);
  if (!boundary) return [];
  const boundaryBuf = Buffer.from("\r\n--" + boundary);
  const startBoundary = Buffer.from("--" + boundary);
  const parts: Part[] = [];
  let pos = 0;
  if (buffer.subarray(0, startBoundary.length).equals(startBoundary)) {
    pos = startBoundary.length;
    if (buffer[pos] === 0x0d && buffer[pos + 1] === 0x0a) pos += 2;
  } else {
    const idx = buffer.indexOf(boundaryBuf);
    if (idx === -1) return parts;
    pos = idx + boundaryBuf.length;
  }
  while (pos < buffer.length) {
    const headerEnd = buffer.indexOf(Buffer.from("\r\n\r\n"), pos);
    if (headerEnd === -1) break;
    const headerBlock = buffer.subarray(pos, headerEnd).toString("utf8").toLowerCase();
    let bodyEnd = buffer.indexOf(boundaryBuf, headerEnd + 4);
    if (bodyEnd === -1) bodyEnd = buffer.length;
    let body = buffer.subarray(headerEnd + 4, bodyEnd);
    if (body.length >= 2 && body.subarray(body.length - 2).equals(CRLF))
      body = body.subarray(0, body.length - 2);
    const nextPos = bodyEnd + boundaryBuf.length;
    if (nextPos < buffer.length && buffer[nextPos] === DASH && buffer[nextPos + 1] === DASH) break;
    pos = nextPos;
    const lines = headerBlock.split(/\r?\n/);
    let name = "";
    let filename: string | undefined;
    let mimetype = "application/octet-stream";
    for (const line of lines) {
      if (line.startsWith("content-disposition:")) {
        const d = parseDisposition(line);
        name = d.name ?? "";
        filename = d.filename;
      } else if (line.startsWith("content-type:")) {
        mimetype = parseContentType(line);
      }
    }
    if (!name) continue;
    parts.push({ name, filename, mimetype, data: body });
  }
  return parts;
}
