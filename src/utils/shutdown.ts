export type ShutdownDeps = {
  /** Stops the periodic jobs (auto-close). */
  stopTimers: () => void;
  /** Stops accepting connections and closes the open ones; `done` is called when that is over. */
  closeServer: (done: () => void) => void;
  closePool: () => Promise<unknown>;
  exit: (code: number) => void;
  log?: (message: string) => void;
  /** After this long the process exits 1 whatever is still open. Default 8000 (Docker waits 10 s). */
  forceAfterMs?: number;
};

/**
 * Graceful stop for SIGTERM / SIGINT: stop the timers, close the server, close
 * the database pool, exit 0. Only the first signal counts. A hung step ends in
 * exit 1 after `forceAfterMs`.
 */
export function createShutdown(deps: ShutdownDeps): (signal: string) => void {
  const log = deps.log ?? ((message: string) => console.log(message));
  let started = false;

  return (signal: string) => {
    if (started) return;
    started = true;
    log(`Received ${signal}, shutting down.`);

    const force = setTimeout(() => {
      log("Shutdown took too long, forcing exit.");
      deps.exit(1);
    }, deps.forceAfterMs ?? 8000);
    force.unref();

    deps.stopTimers();
    deps.closeServer(() => {
      deps
        .closePool()
        .catch((err: unknown) => {
          log(`Error closing the MySQL pool: ${err instanceof Error ? err.message : String(err)}`);
        })
        .finally(() => {
          clearTimeout(force);
          deps.exit(0);
        });
    });
  };
}
