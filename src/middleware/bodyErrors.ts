import type { NextFunction, Request, Response } from "express";
import { FileUploadError, MAX_UPLOAD_BYTES } from "../utils/chatFileStorage.js";
import { isUploadPath } from "../routes/mountApi.js";

/**
 * A request body over the body-parser limit answers JSON instead of the
 * default HTML page. On the upload route (a base64 file far above 50 MB) it is
 * the same file_too_large error as the other upload errors; any other route
 * only has the small default limit, so it answers body_too_large.
 */
export function jsonBodyErrorHandler(err: unknown, req: Request, res: Response, next: NextFunction): void {
  if (typeof err === "object" && err !== null && (err as { type?: string }).type === "entity.too.large") {
    if (!isUploadPath(req.path ?? "")) {
      res.status(413).json({
        success: false,
        reason: "body_too_large",
        message: "Request body too large",
      });
      return;
    }
    const error = new FileUploadError("file_too_large", MAX_UPLOAD_BYTES);
    res.status(413).json({
      success: false,
      reason: error.reason,
      message: error.message,
      maxBytes: error.maxBytes,
    });
    return;
  }
  next(err);
}

/**
 * Last stop for an error nobody handled: a generic JSON 500. The error is
 * logged, never sent: a mysql2 error carries the whole SQL statement.
 */
export function finalErrorHandler(err: unknown, _req: Request, res: Response, next: NextFunction): void {
  if (res.headersSent) {
    console.error("Unhandled request error:", err);
    next(err);
    return;
  }
  // A client mistake (malformed JSON, unsupported charset...) carries its own
  // 4xx status; it is the caller's fault, not a server error.
  const status = clientErrorStatus(err);
  if (status !== null) {
    const expose = (err as { expose?: unknown }).expose === true && err instanceof Error;
    res.status(status).json({ success: false, message: expose ? err.message : "Bad request" });
    return;
  }
  console.error("Unhandled request error:", err);
  res.status(500).json({ success: false, message: "Internal server error" });
}

function clientErrorStatus(err: unknown): number | null {
  if (typeof err !== "object" || err === null) return null;
  const { status, statusCode } = err as { status?: unknown; statusCode?: unknown };
  const code = typeof status === "number" ? status : statusCode;
  return typeof code === "number" && code >= 400 && code <= 499 ? code : null;
}
