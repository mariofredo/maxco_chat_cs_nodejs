/** Largest page a caller can ask for. */
export const MAX_PAGE_SIZE = 200;
/** Largest page number; keeps `(page - 1) * pageSize` a small safe integer. */
export const MAX_PAGE = 100_000;

/** A whole number at or above 1, else null. Numeric strings are accepted. */
function wholeNumber(value: unknown): number | null {
  const n = Math.trunc(Number(value));
  return Number.isFinite(n) && n >= 1 ? n : null;
}

/** Page number from a query string or body: whole, 1 to MAX_PAGE, `fallback` when unusable. */
export function clampPage(value: unknown, fallback = 1): number {
  const n = wholeNumber(value);
  return n === null ? fallback : Math.min(n, MAX_PAGE);
}

/** Page size from a query string or body: whole, 1 to MAX_PAGE_SIZE, `fallback` when unusable. */
export function clampPageSize(value: unknown, fallback: number): number {
  const n = wholeNumber(value);
  return n === null ? fallback : Math.min(n, MAX_PAGE_SIZE);
}
