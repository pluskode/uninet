/**
 * Test client for in-process requests. Use with app.server.
 * Requires optional dependency: npm install supertest @types/supertest
 */

import type { App } from "../types.js";

export interface TestClient {
  get(path: string): TestRequest;
  post(path: string): TestRequest;
  put(path: string): TestRequest;
  patch(path: string): TestRequest;
  delete(path: string): TestRequest;
}

export interface TestRequest {
  set(field: string, value: string): TestRequest;
  send(body: unknown): TestRequest;
  expect(status: number): TestRequest;
  then<T>(onFulfilled: (res: { status: number; body: unknown }) => T | Promise<T>): Promise<T>;
}

/**
 * Create a supertest-style test client for the app.
 * Requires: npm install supertest (optional peer)
 */
export async function createTestClient(app: App): Promise<TestClient> {
  const server = app.server;
  if (!server) throw new Error("uninet: createTestClient requires app.server. Ensure app has been created with createServer().");
  try {
    const { default: supertest } = await import("supertest");
    return supertest(server as import("node:http").Server);
  } catch {
    throw new Error("uninet: createTestClient requires optional dependency 'supertest'. Install with: npm install supertest");
  }
}
