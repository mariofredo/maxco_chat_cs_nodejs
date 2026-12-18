import express, { type Express, type NextFunction, type Request, type RequestHandler, type Response, type Router } from "express";
import { requireApiKey } from "../middleware/apiKey.js";

/** Body limit of every API route except the upload. */
export const DEFAULT_JSON_LIMIT = "1mb";
/**
 * Base64 uploads: a 50 MB file (MAX_UPLOAD_BYTES) is about 67 MB of base64, so
 * the limit leaves room for it plus the JSON around it. The real 50 MB check is
 * in saveChatFile.
 */
export const UPLOAD_JSON_LIMIT = "72mb";
export const UPLOAD_FULL_PATH = "/api/chats/crm/chat/upload";

/** Express routes ignore case and a trailing slash, so the upload route must too. */
export function isUploadPath(fullPath: string): boolean {
  return fullPath.toLowerCase().replace(/\/+$/, "") === UPLOAD_FULL_PATH;
}

const defaultJson = express.json({ limit: DEFAULT_JSON_LIMIT });
const uploadJson = express.json({ limit: UPLOAD_JSON_LIMIT });

/** The big parser only for the upload; `req.path` is relative to the mount, so the mount is put back. */
function jsonByRoute(req: Request, res: Response, next: NextFunction): void {
  const parser = req.method === "POST" && isUploadPath(req.baseUrl + req.path) ? uploadJson : defaultJson;
  parser(req, res, next);
}

/**
 * Uploaded chat files. `nosniff` keeps a browser from treating a file as
 * another type than the one declared by its extension.
 */
export function uploadsStatic(root = "uploads"): RequestHandler {
  return express.static(root, {
    setHeaders(res) {
      res.setHeader("X-Content-Type-Options", "nosniff");
    },
  });
}

/**
 * Mounts the REST API. The API key is checked BEFORE a body is read, so a
 * caller without the key cannot make the server buffer a large body.
 */
export function mountApi(app: Express, routers: { chatRoutes: Router; clientRoutes: Router }): void {
  app.use("/api/chats", requireApiKey, jsonByRoute, routers.chatRoutes);
  app.use("/api/client", requireApiKey, defaultJson, routers.clientRoutes);
}
