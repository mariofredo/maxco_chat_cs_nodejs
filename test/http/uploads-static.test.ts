// Uploaded files are served from the API's own origin; nosniff stops a browser
// from treating a file as another type than the one the server declared.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import express from "express";
import { uploadsStatic } from "../../src/routes/mountApi.js";

let server: http.Server;
let dir = "";
let base = "";
const BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);

before(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "uploads-static-"));
  await writeFile(path.join(dir, "a.png"), BYTES);
  const app = express();
  app.use("/uploads", uploadsStatic(dir));
  server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await rm(dir, { recursive: true, force: true });
});

test("a stored file is served with its bytes and X-Content-Type-Options: nosniff", async () => {
  const res = await fetch(`${base}/uploads/a.png`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  assert.deepEqual(Buffer.from(await res.arrayBuffer()), BYTES);
});

test("a missing file is a 404", async () => {
  const res = await fetch(`${base}/uploads/missing.png`);
  assert.equal(res.status, 404);
});
