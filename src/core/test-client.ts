/**
 * Test client placeholder. uninet uses uWS only; for integration tests, hit the listening server over HTTP.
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

/** uninet uses uWS only; no in-process Node server. Use HTTP requests to the listening server for integration tests. */
export function createTestClient(_app: App): Promise<TestClient> {
  return Promise.reject(new Error("uninet: createTestClient is not available (uWS only). Use HTTP requests to the listening server for integration tests."));
}
