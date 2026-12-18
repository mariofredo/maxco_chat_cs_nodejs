// Node runs as PID 1 in the container. Without its own SIGTERM handler the
// kernel ignores the signal and `docker stop` waits 10 s and then kills the
// process in the middle of a transaction.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createShutdown } from "../../src/utils/shutdown.js";

const tick = (ms = 0) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function fakeDeps(overrides: Partial<Parameters<typeof createShutdown>[0]> = {}) {
  const calls: string[] = [];
  const logs: string[] = [];
  const deps = {
    stopTimers: () => {
      calls.push("stop");
    },
    closeServer: (done: () => void) => {
      calls.push("close");
      done();
    },
    closePool: async () => {
      calls.push("pool");
    },
    exit: (code: number) => {
      calls.push(`exit:${code}`);
    },
    log: (message: string) => {
      logs.push(message);
    },
    forceAfterMs: 30,
    ...overrides,
  };
  return { deps, calls, logs };
}

test("stops the timers, closes the server, closes the pool, then exits 0", async () => {
  const { deps, calls } = fakeDeps();
  createShutdown(deps)("SIGTERM");
  await tick();
  assert.deepEqual(calls, ["stop", "close", "pool", "exit:0"]);
});

test("a second signal while shutting down changes nothing", async () => {
  const { deps, calls } = fakeDeps();
  const shutdown = createShutdown(deps);
  shutdown("SIGTERM");
  shutdown("SIGINT");
  await tick();
  assert.equal(calls.filter((c) => c === "close").length, 1);
  assert.deepEqual(calls.filter((c) => c.startsWith("exit")), ["exit:0"]);
});

test("a server that never finishes closing is forced to exit 1", async () => {
  const { deps, calls } = fakeDeps({
    closeServer: () => {},
    forceAfterMs: 20,
  });
  createShutdown(deps)("SIGTERM");
  await tick(100);
  assert.deepEqual(calls.filter((c) => c.startsWith("exit")), ["exit:1"]);
});

test("a pool that fails to close is logged and the exit is still 0", async () => {
  const { deps, calls, logs } = fakeDeps({
    closePool: async () => {
      throw new Error("pool broke");
    },
  });
  createShutdown(deps)("SIGTERM");
  await tick();
  assert.deepEqual(calls.filter((c) => c.startsWith("exit")), ["exit:0"]);
  assert.ok(logs.some((l) => l.includes("pool broke")), logs.join(" | "));
});

test("after a normal shutdown the force timer does not exit 1 later", async () => {
  const { deps, calls } = fakeDeps({ forceAfterMs: 30 });
  createShutdown(deps)("SIGTERM");
  await tick(80);
  assert.deepEqual(calls.filter((c) => c.startsWith("exit")), ["exit:0"]);
});
