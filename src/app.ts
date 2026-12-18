import "dotenv/config";
import express from "express";
import cors from "cors";
import http from "http";
import { Server } from "socket.io";
import chatRoutes from "./routes/chatRoutes.js";
import clientRoutes from "./routes/clientRoutes.js";
import { registerChatSocket } from "./sockets/chatSocket.js";
import { registerPresenceSocket } from "./sockets/presenceSocket.js";
import { registerTypingSocket } from "./sockets/typingSocket.js";
import { setIO } from "./sockets/io.js";
import { requireSocketApiKey } from "./middleware/apiKey.js";
import { mountApi, uploadsStatic } from "./routes/mountApi.js";
import { finalErrorHandler, jsonBodyErrorHandler } from "./middleware/bodyErrors.js";
import { runAutoClose } from "./services/autoCloseService.js";
import { startNonOverlappingInterval } from "./utils/interval.js";
import { createShutdown } from "./utils/shutdown.js";
import { pool } from "./config/db.js";
import {
  parseAllowedOrigins,
  invalidOriginEntries,
  expressCorsOptions,
  socketServerOptions,
} from "./utils/corsOrigins.js";
import path from "path";


// Safety net only: a rejected promise nobody awaited is logged instead of
// stopping the whole server (every socket, every open chat). The handlers
// themselves still catch their own errors.
process.on("unhandledRejection", (reason) => {
  console.error("[unhandledRejection]", reason);
});

const app = express();

// Websites allowed to call the API from a browser (env CORS_ALLOWED_ORIGINS).
// Unset = every origin, as before. Same list for REST and Socket.IO.
const allowedOrigins = parseAllowedOrigins(process.env.CORS_ALLOWED_ORIGINS);
if (allowedOrigins === null) {
  console.log("[cors] CORS_ALLOWED_ORIGINS not set - every origin is allowed.");
} else {
  console.log(`[cors] allowed origins: ${allowedOrigins.join(", ")}`);
  const invalid = invalidOriginEntries(allowedOrigins);
  if (invalid.length > 0) {
    console.warn(
      `[cors] these entries can never match a browser origin (use scheme://host[:port], no path): ${invalid.join(", ")}`
    );
  }
}

// middleware urutannya harus rapi
app.use(cors(expressCorsOptions(allowedOrigins)));
// Body parsers are mounted per route inside mountApi, after the API key check.

app.get("/", (_req, res) => {
  res.status(200).send("OK");
});

// Kesehatan wajib terbuka: dipakai Docker HEALTHCHECK (tanpa header).
app.get("/healthz", (_req, res) => {
  res.status(200).json({ ok: true });
});

// routes REST — semua wajib API key (header X-API-Key), checked before any
// body is read. /api/client is the route set for the app client (unread
// badge, ...), kept apart from /api/chats so client changes never touch the
// CRM code.
mountApi(app, { chatRoutes, clientRoutes });
// app.use("/api/messages", messageRoutes);
app.use("/uploads", uploadsStatic());
// A body over its limit answers JSON 413: file_too_large on the upload route,
// body_too_large anywhere else.
app.use(jsonBodyErrorHandler);
app.use(finalErrorHandler);


// bikin HTTP server
const server = http.createServer(app);

// pasang socket.io
const io = new Server(server, {
  ...socketServerOptions(allowedOrigins),
  // Same room as BODY_LIMIT for a 50 MB file sent as base64 over send_message.
  // A message above this still makes Socket.IO drop the connection, so the
  // clients check the size before sending.
  maxHttpBufferSize: 72 * 1024 * 1024
});
// Semua koneksi socket wajib bawa API key (auth/query/header)
io.use(requireSocketApiKey);
setIO(io);

// Closes idle Customer Support chats (list_chat_config.auto_close_minutes,
// 0 = off). One pass per minute, never two at once.
const stopAutoClose = startNonOverlappingInterval(runAutoClose, 60_000);

// pasang handler socket
io.on("connection", (socket) => {
  console.log("Client connected:", socket.id);
  registerChatSocket(io, socket);
  registerPresenceSocket(socket);
  registerTypingSocket(socket);
});

const PORT = Number(process.env.PORT) || 3000;
server.listen(PORT, "0.0.0.0", () => console.log(`Listening on ${PORT}`));

// Node is PID 1 in the container: without handlers the kernel ignores SIGTERM
// and `docker stop` kills the process after 10 s, in the middle of a
// transaction. io.close() also closes the HTTP server.
const shutdown = createShutdown({
  stopTimers: stopAutoClose,
  closeServer: (done) => {
    void io.close(() => done());
  },
  closePool: () => pool.end(),
  exit: (code) => process.exit(code),
});
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
