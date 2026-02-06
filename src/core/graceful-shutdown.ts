/**
 * Graceful shutdown helper: listen for signals (SIGTERM, SIGINT) and call app.close().
 */

import type { App } from "../types.js";

export interface GracefulShutdownOptions {
  /** Signals to listen for (default: ['SIGTERM', 'SIGINT']) */
  signals?: NodeJS.Signals[];
  /** Optional callback after close (e.g. process.exit(0)) */
  onClosed?: () => void;
  /** Max ms to wait for connections to drain. Default: no limit (Node close waits until all done). */
  drainTimeout?: number;
}

const DEFAULT_SIGNALS: NodeJS.Signals[] = ["SIGTERM", "SIGINT"];

/**
 * Registers signal handlers that call app.close(). Call once after app.listen().
 */
export function gracefulShutdown(
  app: App,
  options: GracefulShutdownOptions = {}
): () => void {
  const { signals = DEFAULT_SIGNALS, onClosed } = options;
  const cleanup = () => {
    for (const sig of signals) {
      process.removeListener(sig, handler);
    }
  };
  const handler = async () => {
    cleanup();
    try {
      const closePromise = app.close();
      const result =
        options.drainTimeout != null && options.drainTimeout > 0
          ? await Promise.race([
              closePromise,
              new Promise<"timeout">((r) => setTimeout(() => r("timeout"), options.drainTimeout)),
            ])
          : await closePromise;
      if (result === "timeout") {
        console.warn("[uninet] Graceful shutdown: drain timeout reached, some connections may remain open.");
      }
      onClosed?.();
    } catch (err) {
      console.error("Graceful shutdown error:", err);
      process.exitCode = 1;
      onClosed?.();
    }
  };
  for (const sig of signals) {
    process.on(sig, handler);
  }
  return cleanup;
}
