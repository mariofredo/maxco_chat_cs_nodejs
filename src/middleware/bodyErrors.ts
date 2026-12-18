import type { NextFunction, Request, Response } from "express";
import { FileUploadError, MAX_UPLOAD_BYTES } from "../utils/chatFileStorage.js";
import { UPLOAD_FULL_PATH } from "../routes/mountApi.js";

/**
 * A request body over the body-parser limit answers JSON instead of the
 * default HTML page. On the upload route (a base64 file far above 50 MB) it is
 * the same file_too_large error as the other upload errors; any other route
 * only has the small default limit, so it answers body_too_large.
 */
export function jsonBodyErrorHandler(err: unknown, req: Request, res: Response, next: NextFunction): void {
  if (typeof err === "object" && err !== null && (err as { type?: string }).type === "entity.too.large") {
    if (req.path !== UPLOAD_FULL_PATH) {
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
  console.error("Unhandled request error:", err);
  if (res.headersSent) {
    next(err);
    return;
  }
  res.status(500).json({ success: false, message: "Internal server error" });
}
