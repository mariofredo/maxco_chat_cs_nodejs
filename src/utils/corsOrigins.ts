import type { CorsOptions } from "cors";
import type { ServerOptions } from "socket.io";

/**
 * CORS allowlist from env CORS_ALLOWED_ORIGINS: the websites (browsers) that
 * may call the REST API and Socket.IO.
 *
 * - Unset, blank or containing "*": open, every origin is allowed (the
 *   behaviour before this setting existed).
 * - A comma-separated list of `scheme://host[:port]` (no path): only those
 *   origins are allowed. Scheme, host and port must all match.
 *
 * A request with no Origin header (the mobile app, the CRM server, curl) is
 * never refused here: CORS is a browser rule, and the API key is what protects
 * the data. A browser always sends Origin, on Socket.IO WebSocket upgrades too.
 */

/** null = every origin is allowed. */
export type AllowedOrigins = string[] | null;

function normalizeOrigin(value: string): string {
  return value.trim().replace(/\/+$/, "").toLowerCase();
}

export function parseAllowedOrigins(raw: string | undefined): AllowedOrigins {
  const entries = (raw ?? "")
    .split(",")
    .map(normalizeOrigin)
    .filter((entry) => entry.length > 0);
  if (entries.length === 0 || entries.includes("*")) return null;
  return [...new Set(entries)];
}

export function isOriginAllowed(
  origin: string | undefined,
  allowed: AllowedOrigins
): boolean {
  if (allowed === null) return true;
  if (!origin || origin.trim() === "") return true;
  return allowed.includes(normalizeOrigin(origin));
}

/**
 * Entries that can never equal a browser Origin (no scheme, or a path), so a
 * typo shows up in the boot log. "null" is valid: a page opened from a file.
 */
export function invalidOriginEntries(allowed: string[]): string[] {
  return allowed.filter(
    (entry) => entry !== "null" && !/^[a-z][a-z0-9+.-]*:\/\/[^/\s]+$/.test(entry)
  );
}

/** Options for the `cors()` middleware; undefined keeps its open default. */
export function expressCorsOptions(allowed: AllowedOrigins): CorsOptions | undefined {
  return allowed === null ? undefined : { origin: allowed };
}

/**
 * Socket.IO options. `cors` only governs the HTTP long-polling transport; a
 * browser opens a WebSocket without any CORS check, so with a list set the
 * Origin header is checked on every handshake and upgrade as well.
 */
export function socketServerOptions(
  allowed: AllowedOrigins
): Pick<Partial<ServerOptions>, "cors" | "allowRequest"> {
  if (allowed === null) return { cors: { origin: "*" } };
  return {
    cors: { origin: allowed },
    allowRequest: (req, callback) => {
      callback(null, isOriginAllowed(req.headers.origin, allowed));
    },
  };
}
