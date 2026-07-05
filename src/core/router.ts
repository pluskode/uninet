/**
 * Trie-based router: method + path, param extraction.
 * No regex; linear scan over path segments.
 */

import type { HttpHandler, HttpRouteOptions, WsHandlers, SseStreamFactory, WsNamespace } from "../types.js";

const SLASH = "/";

interface HttpRoute {
  kind: "http";
  method: string;
  handler: HttpHandler;
  streamBody?: boolean;
  bodySchema?: { parse(data: unknown): unknown };
  querySchema?: { parse(data: unknown): unknown };
}

interface WsRoute {
  kind: "ws";
  handlers: WsHandlers;
  namespace: WsNamespace;
}

interface SseRoute {
  kind: "sse";
  streamFactory: SseStreamFactory;
}

type Route = HttpRoute | WsRoute | SseRoute;

interface TrieNode {
  static?: Map<string, TrieNode>;
  param?: { name: string; node: TrieNode };
  route?: Route;
}

function splitPath(path: string): string[] {
  if (!path || path === SLASH) return [];
  const s = path.startsWith(SLASH) ? path.slice(1) : path;
  return s.split(SLASH).filter(Boolean);
}

/** Extract next path segment without allocating array. Returns [segment, nextStart]. */
function nextSegment(path: string, start: number): [string, number] {
  const len = path.length;
  let i = start;
  if (i < len && path.charCodeAt(i) === 47) i++;
  if (i >= len) return ["", len];
  const slash = path.indexOf(SLASH, i);
  const seg = slash === -1 ? path.slice(i) : path.slice(i, slash);
  return [seg, slash === -1 ? len : slash];
}

export class Router {
  private roots: Map<string, TrieNode> = new Map();
  private matchCache: Map<string, { route: Route }> = new Map();

  private ensureMethod(method: string): TrieNode {
    let root = this.roots.get(method);
    if (!root) {
      root = { static: new Map() };
      this.roots.set(method, root);
    }
    return root;
  }

  private addToNode(node: TrieNode, segments: string[], route: Route): void {
    if (segments.length === 0) {
      node.route = route;
      return;
    }
    const seg = segments[0];
    const rest = segments.slice(1);
    if (seg.startsWith(":")) {
      const name = seg.slice(1);
      if (!node.param) {
        node.param = { name, node: { static: new Map() } };
      }
      this.addToNode(node.param.node, rest, route);
      return;
    }
    let next = node.static?.get(seg);
    if (!next) {
      next = { static: new Map() };
      if (!node.static) node.static = new Map();
      node.static.set(seg, next);
    }
    this.addToNode(next, rest, route);
  }

  addHttp(method: string, path: string, handler: HttpHandler, options?: HttpRouteOptions): void {
    const segments = splitPath(path);
    const root = this.ensureMethod(method);
    this.addToNode(root, segments, {
      kind: "http",
      method,
      handler,
      streamBody: options?.streamBody,
      bodySchema: options?.body,
      querySchema: options?.query,
    });
  }

  addWs(path: string, handlers: WsHandlers, namespace: WsNamespace): void {
    const segments = splitPath(path);
    const root = this.ensureMethod("WS");
    this.addToNode(root, segments, { kind: "ws", handlers, namespace });
  }

  addSse(path: string, streamFactory: SseStreamFactory): void {
    const segments = splitPath(path);
    const root = this.ensureMethod("GET");
    this.addToNode(root, segments, { kind: "sse", streamFactory });
  }

  match(method: string, path: string): { route: Route; params: Record<string, string> } | null {
    const cacheKey = method + ":" + path;
    const cached = this.matchCache.get(cacheKey);
    if (cached) {
      return { route: cached.route, params: {} };
    }

    const root = this.roots.get(method) ?? this.roots.get("*");
    if (!root) return null;
    const params: Record<string, string> = {};
    const found = this.walkPath(root, path, 0, params);
    if (found) {
      if (Object.keys(params).length === 0) {
        this.matchCache.set(cacheKey, { route: found });
      }
      return { route: found, params };
    }
    return null;
  }

  /** Match WebSocket upgrade by path only. */
  matchWs(path: string): { handlers: WsHandlers; params: Record<string, string>; namespace: WsNamespace } | null {
    const result = this.match("WS", path);
    if (!result || result.route.kind !== "ws") return null;
    return { handlers: result.route.handlers, params: result.params, namespace: result.route.namespace };
  }

  /** Walk path string directly without allocating segments array (hot path). */
  private walkPath(
    node: TrieNode,
    path: string,
    start: number,
    params: Record<string, string>
  ): Route | null {
    const [seg, nextStart] = nextSegment(path, start);
    if (seg === "") return node.route ?? null;
    const nextStatic = node.static?.get(seg);
    if (nextStatic) {
      const r = this.walkPath(nextStatic, path, nextStart, params);
      if (r) return r;
    }
    if (node.param) {
      params[node.param.name] = seg;
      const r = this.walkPath(node.param.node, path, nextStart, params);
      if (r) return r;
      delete params[node.param.name];
    }
    return null;
  }

  /** List all registered HTTP routes (method + path). */
  listHttpRoutes(): { method: string; path: string }[] {
    const out: { method: string; path: string }[] = [];
    for (const [method, root] of this.roots) {
      if (method === "WS") continue;
      this.collectPaths(root, [], method, out);
    }
    return out;
  }

  private collectPaths(
    node: TrieNode,
    prefix: string[],
    method: string,
    out: { method: string; path: string }[]
  ): void {
    if (node.route?.kind === "http") {
      const path = prefix.length === 0 ? "/" : "/" + prefix.join("/");
      out.push({ method, path });
    }
    if (node.static) {
      for (const [seg, child] of node.static) {
        this.collectPaths(child, [...prefix, seg], method, out);
      }
    }
    if (node.param) {
      this.collectPaths(node.param.node, [...prefix, ":" + node.param.name], method, out);
    }
  }
}
