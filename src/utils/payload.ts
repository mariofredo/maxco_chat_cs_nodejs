/**
 * Readers for input that comes from outside (Socket.IO frames, request
 * bodies). TypeScript types are erased at runtime, so a client can send any
 * JSON value where a handler expects an object or a string.
 */

const ID_PATTERN = /^[1-9]\d{0,18}$/;

/** The value when it is a plain object (not null, not an array), else null. */
export function asRecord(data: unknown): Record<string, unknown> | null {
  return typeof data === "object" && data !== null && !Array.isArray(data)
    ? (data as Record<string, unknown>)
    : null;
}

/**
 * A database id as a string: a safe positive integer, or a string of digits
 * (at most 19 characters, no leading zero). Anything else gives null.
 */
export function idString(value: unknown): string | null {
  if (typeof value === "number") {
    return Number.isSafeInteger(value) && value > 0 ? String(value) : null;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    return ID_PATTERN.test(trimmed) ? trimmed : null;
  }
  return null;
}

/** A trimmed non-empty string of at most `max` characters, else null. */
export function boundedString(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 && trimmed.length <= max ? trimmed : null;
}

/**
 * An id the client may send as a string or as a number (user and admin ids):
 * a short string, or a safe positive integer, as a string.
 */
export function boundedId(value: unknown, max: number): string | null {
  if (typeof value === "number") {
    const id = idString(value);
    return id !== null && id.length <= max ? id : null;
  }
  return boundedString(value, max);
}

/**
 * `req.body` when it is a plain object; Express 5 leaves it undefined without a
 * JSON body. Values stay `any`, as `req.body` was: the controllers validate them.
 */
export function bodyOf(req: { body?: unknown }): Record<string, any> {
  return asRecord(req.body) ?? {};
}
