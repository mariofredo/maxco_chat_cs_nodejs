// CORS_ALLOWED_ORIGINS: which websites (browsers) may call the REST API and
// Socket.IO. Empty = every origin, as before. Requests with no Origin header
// (mobile app, curl, the CRM server) are never refused by this.
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import cors from "cors";
import { Server } from "socket.io";
import {
  parseAllowedOrigins,
  isOriginAllowed,
  invalidOriginEntries,
  expressCorsOptions,
  socketServerOptions,
} from "../../src/utils/corsOrigins.js";

const CRM = "https://crm.example.com";
const ADMIN = "https://admin.example.com";
const OTHER = "https://evil.example.net";

// ---- parseAllowedOrigins -------------------------------------------------

test("an unset, blank or comma-only value means open (null)", () => {
  for (const raw of [undefined, "", "   ", ",", " , ,"]) {
    assert.equal(parseAllowedOrigins(raw), null, JSON.stringify(raw));
  }
});

test("* anywhere in the list means open (null)", () => {
  assert.equal(parseAllowedOrigins("*"), null);
  assert.equal(parseAllowedOrigins(`${CRM}, *`), null);
});

test("origins are trimmed, lower-cased, stripped of a trailing slash and de-duplicated, order kept", () => {
  const list = parseAllowedOrigins(` ${CRM}/ ,HTTPS://Admin.Example.com,${CRM},`);
  assert.deepEqual(list, [CRM, ADMIN]);
});

// ---- isOriginAllowed -----------------------------------------------------

test("open mode allows every origin and a missing one", () => {
  for (const origin of [undefined, "", CRM, OTHER, "null"]) {
    assert.equal(isOriginAllowed(origin, null), true, JSON.stringify(origin));
  }
});

test("a request with no Origin header is allowed even when a list is set", () => {
  const list = parseAllowedOrigins(CRM);
  assert.equal(isOriginAllowed(undefined, list), true);
  assert.equal(isOriginAllowed("", list), true);
});

test("a listed origin is allowed, an unlisted one is not", () => {
  const list = parseAllowedOrigins(`${CRM},${ADMIN}`);
  assert.equal(isOriginAllowed(CRM, list), true);
  assert.equal(isOriginAllowed(ADMIN, list), true);
  assert.equal(isOriginAllowed(OTHER, list), false);
});

test("scheme, port and host must match exactly; case and a trailing slash do not matter", () => {
  const list = parseAllowedOrigins(CRM);
  assert.equal(isOriginAllowed("http://crm.example.com", list), false);
  assert.equal(isOriginAllowed("https://crm.example.com:8443", list), false);
  assert.equal(isOriginAllowed("https://sub.crm.example.com", list), false);
  assert.equal(isOriginAllowed("https://crm.example.com.evil.net", list), false);
  assert.equal(isOriginAllowed("HTTPS://CRM.EXAMPLE.COM", list), true);
  assert.equal(isOriginAllowed("https://crm.example.com/", list), true);
});

test("the origin 'null' (a page opened from a file) is refused unless it is listed", () => {
  assert.equal(isOriginAllowed("null", parseAllowedOrigins(CRM)), false);
  assert.equal(isOriginAllowed("null", parseAllowedOrigins(`${CRM},null`)), true);
});

// ---- invalidOriginEntries ------------------------------------------------

test("entries that can never match a browser Origin are reported", () => {
  const list = ["https://a.example.com", "crm.example.com", "https://a.example.com/app", "null", "http://localhost:3000"];
  assert.deepEqual(invalidOriginEntries(list), ["crm.example.com", "https://a.example.com/app"]);
});

// ---- REST: the real cors middleware, driven over HTTP --------------------

type Reply = { status: number; headers: http.IncomingHttpHeaders };

function send(port: number, path: string, method: string, headers: Record<string, string>): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, path, method, headers }, (res) => {
      res.resume();
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers }));
    });
    req.on("error", reject);
    req.end();
  });
}

async function withRest(raw: string | undefined, fn: (port: number) => Promise<void>): Promise<void> {
  const app = express();
  app.use(cors(expressCorsOptions(parseAllowedOrigins(raw))));
  app.get("/ping", (_req, res) => {
    res.json({ ok: true });
  });
  const server = http.createServer(app);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  try {
    await fn((server.address() as AddressInfo).port);
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
  }
}

test("REST, open mode: any origin gets Access-Control-Allow-Origin *", async () => {
  await withRest(undefined, async (port) => {
    const r = await send(port, "/ping", "GET", { Origin: OTHER });
    assert.equal(r.status, 200);
    assert.equal(r.headers["access-control-allow-origin"], "*");
  });
});

test("REST, list set: a listed origin is echoed back and the response varies by Origin", async () => {
  await withRest(`${CRM},${ADMIN}`, async (port) => {
    const r = await send(port, "/ping", "GET", { Origin: ADMIN });
    assert.equal(r.status, 200);
    assert.equal(r.headers["access-control-allow-origin"], ADMIN);
    assert.match(String(r.headers["vary"]), /Origin/i);
  });
});

test("REST, list set: an unlisted origin gets no CORS header, so the browser blocks it", async () => {
  await withRest(CRM, async (port) => {
    const r = await send(port, "/ping", "GET", { Origin: OTHER });
    assert.equal(r.headers["access-control-allow-origin"], undefined);
  });
});

test("REST, list set: a call with no Origin header still works (mobile app, CRM server, curl)", async () => {
  await withRest(CRM, async (port) => {
    const r = await send(port, "/ping", "GET", {});
    assert.equal(r.status, 200);
  });
});

test("REST, list set: the preflight of a listed origin allows X-API-Key, an unlisted one gets nothing", async () => {
  await withRest(CRM, async (port) => {
    const asked = { "Access-Control-Request-Method": "GET", "Access-Control-Request-Headers": "x-api-key,content-type" };
    const ok = await send(port, "/ping", "OPTIONS", { Origin: CRM, ...asked });
    assert.equal(ok.status, 204);
    assert.equal(ok.headers["access-control-allow-origin"], CRM);
    assert.match(String(ok.headers["access-control-allow-headers"]), /x-api-key/i);

    const bad = await send(port, "/ping", "OPTIONS", { Origin: OTHER, ...asked });
    assert.equal(bad.headers["access-control-allow-origin"], undefined);
  });
});

// ---- Socket.IO: the engine handshake over HTTP ---------------------------

async function withSocket(raw: string | undefined, fn: (port: number) => Promise<void>): Promise<void> {
  const server = http.createServer();
  const io = new Server(server, socketServerOptions(parseAllowedOrigins(raw)));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  try {
    await fn((server.address() as AddressInfo).port);
  } finally {
    await io.close();
  }
}

const HANDSHAKE = "/socket.io/?EIO=4&transport=polling";

test("Socket.IO, open mode: any origin may connect and gets Access-Control-Allow-Origin *", async () => {
  await withSocket(undefined, async (port) => {
    const r = await send(port, HANDSHAKE, "GET", { Origin: OTHER });
    assert.equal(r.status, 200);
    assert.equal(r.headers["access-control-allow-origin"], "*");
  });
});

test("Socket.IO, list set: a listed origin connects and is echoed back", async () => {
  await withSocket(`${CRM},${ADMIN}`, async (port) => {
    const r = await send(port, HANDSHAKE, "GET", { Origin: CRM });
    assert.equal(r.status, 200);
    assert.equal(r.headers["access-control-allow-origin"], CRM);
  });
});

test("Socket.IO, list set: an unlisted origin is refused with 403", async () => {
  await withSocket(CRM, async (port) => {
    const r = await send(port, HANDSHAKE, "GET", { Origin: OTHER });
    assert.equal(r.status, 403);
  });
});

test("Socket.IO, list set: a client with no Origin header (the mobile app) still connects", async () => {
  await withSocket(CRM, async (port) => {
    const r = await send(port, HANDSHAKE, "GET", {});
    assert.equal(r.status, 200);
  });
});
