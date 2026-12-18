import * as fs from "fs";

/** Largest file accepted in a chat, measured on the decoded file. */
export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

/**
 * Image, video, PDF (transfer receipts) and Word documents, lowercase,
 * without the dot. Only `docx`: legacy `doc` and macro-enabled `docm` stay out.
 */
export const ALLOWED_UPLOAD_EXTENSIONS: readonly string[] = [
  "jpg",
  "jpeg",
  "png",
  "webp",
  "mp4",
  "mov",
  "pdf",
  "docx",
];

export type FileUploadReason = "file_too_large" | "file_type_not_allowed";

const UPLOAD_MESSAGES: Record<FileUploadReason, string> = {
  file_too_large: "File is larger than 50 MB",
  file_type_not_allowed: `File type not allowed (allowed: ${ALLOWED_UPLOAD_EXTENSIONS.join(", ")})`,
};

/** A chat file that is refused; `message` is shown to the user as is. */
export class FileUploadError extends Error {
  readonly reason: FileUploadReason;
  readonly maxBytes: number;

  constructor(reason: FileUploadReason, maxBytes: number = MAX_UPLOAD_BYTES) {
    super(UPLOAD_MESSAGES[reason]);
    this.name = "FileUploadError";
    this.reason = reason;
    this.maxBytes = maxBytes;
  }
}

/** Longest stored file name; the file system stops at 255 bytes and the timestamp prefix takes some. */
const MAX_FILE_NAME_LENGTH = 120;
/** Longest extension kept when a name is cut, the dot included. */
const MAX_EXTENSION_LENGTH = 10;

/**
 * The file name without any path, limited to [A-Za-z0-9._-], so a name like
 * "../x" cannot write outside the upload folder, and to 120 characters: a
 * longer name is cut in its base, keeping its extension.
 */
export function safeFileName(fileName: string): string {
  const base = String(fileName ?? "").split(/[\\/]/).pop() ?? "";
  const cleaned = base.replace(/[^A-Za-z0-9._-]/g, "_") || "file";
  if (cleaned.length <= MAX_FILE_NAME_LENGTH) return cleaned;
  const dot = cleaned.lastIndexOf(".");
  if (dot <= 0) return cleaned.slice(0, MAX_FILE_NAME_LENGTH);
  const extension = cleaned.slice(dot, dot + MAX_EXTENSION_LENGTH);
  return cleaned.slice(0, Math.min(dot, MAX_FILE_NAME_LENGTH - extension.length)) + extension;
}

/**
 * Checks a base64 chat file: allowed extension, then size. A payload far
 * above the limit is refused from its length alone, before it is decoded;
 * the guard has slack because line breaks in wrapped base64 are not data.
 * The exact limit is checked on the decoded bytes. Throws FileUploadError.
 */
export function validateUpload(
  fileName: string,
  fileDataBase64: string,
  maxBytes: number = MAX_UPLOAD_BYTES,
): { safeName: string; data: Buffer } {
  const safeName = safeFileName(fileName);
  const dot = safeName.lastIndexOf(".");
  const extension = dot >= 0 ? safeName.slice(dot + 1).toLowerCase() : "";
  if (!ALLOWED_UPLOAD_EXTENSIONS.includes(extension)) {
    throw new FileUploadError("file_type_not_allowed", maxBytes);
  }

  const base64 = String(fileDataBase64 ?? "");
  // Base64 of maxBytes is ceil(maxBytes / 3) * 4 characters; 5% + 16 covers
  // line breaks (76-character lines with CRLF add about 2.6%).
  const maxBase64Length = Math.ceil(maxBytes / 3) * 4 * 1.05 + 16;
  if (base64.length > maxBase64Length) {
    throw new FileUploadError("file_too_large", maxBytes);
  }

  const data = Buffer.from(base64, "base64");
  if (data.length > maxBytes) {
    throw new FileUploadError("file_too_large", maxBytes);
  }
  return { safeName, data };
}

/** Validates, then stores a chat file (REST upload). */
export async function saveChatFile(fileName: string, fileDataBase64: string) {
  const { safeName, data } = validateUpload(fileName, fileDataBase64);
  return writeChatFile(safeName, data, fileName);
}

/** Control characters and the invisible bidi marks that can flip how a name reads (U+202E and friends). */
const DISPLAY_NAME_STRIP = /[\u0000-\u001F\u007F-\u009F\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/g;

/**
 * The name shown in the chat bubble: the name the client sent, minus control
 * characters and bidi overrides, so "receipt_<U+202E>fdp.exe.pdf" cannot pose
 * as a PDF. Other Unicode stays. `fallback` is used when nothing is left.
 */
export function sanitizeDisplayFileName(raw: unknown, fallback: string): string {
  const cleaned = String(raw ?? "").replace(DISPLAY_NAME_STRIP, "");
  return cleaned.length > 0 ? cleaned : fallback;
}

/** How many names are tried when files with the same name land in the same millisecond. */
const MAX_NAME_ATTEMPTS = 100;

/**
 * Stores a file that validateUpload already accepted, as
 * <uploadDir>/<timestamp>_<safeName>. The file is created exclusively: when
 * that name is taken (same name in the same millisecond) the next free
 * <timestamp>_<n>_<safeName> is used, so a file is never overwritten.
 * `originalName` goes to the metadata as a display name.
 */
export async function writeChatFile(
  safeName: string,
  data: Buffer,
  originalName: string,
  uploadDir: string = "uploads/chat",
) {
  await fs.promises.mkdir(uploadDir, { recursive: true });
  const stamp = Date.now();
  for (let attempt = 0; attempt < MAX_NAME_ATTEMPTS; attempt++) {
    const name = attempt === 0 ? `${stamp}_${safeName}` : `${stamp}_${attempt}_${safeName}`;
    const filePath = `${uploadDir}/${name}`;
    try {
      await fs.promises.writeFile(filePath, data, { flag: "wx" });
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "EEXIST") continue;
      throw err;
    }
    return {
      contentUrl: filePath,
      metadata: {
        fileName: sanitizeDisplayFileName(originalName, safeName),
        size: data.length,
      },
    };
  }
  throw new Error("Could not find a free file name");
}
