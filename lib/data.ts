/**
 * Data contract and snapshot validation utilities for token-radar-01.
 * Pure erasable TypeScript with zero external dependencies (Node 22+).
 */

export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null; // "YYYY-MM-DD"
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string; // "YYYY-MM-DD"
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SnapshotError";
  }
}

const MS_PER_DAY = 86_400_000;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const VERSIONED_NAME_RE = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

const TOP_LEVEL_KEYS = [
  "as_of",
  "source",
  "floor_usd",
  "protocols",
  "watchlist",
] as const;

const PROTOCOL_KEYS = [
  "slug",
  "name",
  "category",
  "chains",
  "tvl_usd",
  "change_7d",
  "mcap_usd",
  "listed_at",
  "gecko_id",
  "symbol",
] as const;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseUtcDateMs(value: unknown, field: string): number {
  if (typeof value !== "string") {
    throw new SnapshotError(`${field} must be a YYYY-MM-DD string`);
  }
  const match = DATE_RE.exec(value);
  if (match === null) {
    throw new SnapshotError(`${field} must be formatted as YYYY-MM-DD, got ${JSON.stringify(value)}`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(0);
  date.setUTCHours(0, 0, 0, 0);
  date.setUTCFullYear(year, month - 1, day);
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    throw new SnapshotError(`${field} is not a valid calendar date: ${JSON.stringify(value)}`);
  }
  return date.getTime();
}

function assertString(value: unknown, field: string): string {
  if (typeof value !== "string") {
    throw new SnapshotError(`${field} must be a string`);
  }
  return value;
}

function assertNullableString(value: unknown, field: string): string | null {
  if (value === null) {
    return null;
  }
  if (typeof value !== "string") {
    throw new SnapshotError(`${field} must be a string or null`);
  }
  return value;
}

function assertFiniteNumber(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new SnapshotError(`${field} must be a finite number, got ${typeof value}`);
  }
  return value;
}

function assertNullableFiniteNumber(value: unknown, field: string): number | null {
  if (value === null) {
    return null;
  }
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new SnapshotError(`${field} must be a finite number or null, got ${typeof value}`);
  }
  return value;
}

function assertStringArray(value: unknown, field: string): string[] {
  if (!Array.isArray(value)) {
    throw new SnapshotError(`${field} must be an array of strings`);
  }
  const out: string[] = [];
  for (let i = 0; i < value.length; i++) {
    const item = value[i];
    if (typeof item !== "string") {
      throw new SnapshotError(`${field}[${i}] must be a string`);
    }
    out.push(item);
  }
  return out;
}

function parseProtocol(raw: unknown, index: number): SnapshotProtocol {
  if (!isPlainObject(raw)) {
    throw new SnapshotError(`protocols[${index}] must be an object`);
  }
  for (const key of PROTOCOL_KEYS) {
    if (!Object.hasOwn(raw, key)) {
      const slugHint = typeof raw.slug === "string" ? ` (${raw.slug})` : "";
      throw new SnapshotError(`protocols[${index}]${slugHint} is missing required key "${key}"`);
    }
  }

  const slug = assertString(raw.slug, `protocols[${index}].slug`);
  if (slug.trim().length === 0) {
    throw new SnapshotError(`protocols[${index}].slug must be a non-empty string`);
  }

  const prefix = `protocols[${index}] (${slug})`;
  const name = assertString(raw.name, `${prefix}.name`);
  const category = assertNullableString(raw.category, `${prefix}.category`);
  const chains = assertStringArray(raw.chains, `${prefix}.chains`);
  const tvl_usd = assertFiniteNumber(raw.tvl_usd, `${prefix}.tvl_usd`);
  const change_7d = assertNullableFiniteNumber(raw.change_7d, `${prefix}.change_7d`);
  const mcap_usd = assertNullableFiniteNumber(raw.mcap_usd, `${prefix}.mcap_usd`);

  let listed_at: string | null;
  if (raw.listed_at === null) {
    listed_at = null;
  } else {
    parseUtcDateMs(raw.listed_at, `${prefix}.listed_at`);
    listed_at = raw.listed_at as string;
  }

  const gecko_id = assertNullableString(raw.gecko_id, `${prefix}.gecko_id`);
  const symbol = assertNullableString(raw.symbol, `${prefix}.symbol`);

  return {
    slug,
    name,
    category,
    chains,
    tvl_usd,
    change_7d,
    mcap_usd,
    listed_at,
    gecko_id,
    symbol,
  };
}

/**
 * Parse and validate a snapshot JSON payload, returning a normalized Snapshot.
 */
export function parseSnapshot(text: string): Snapshot {
  if (typeof text !== "string") {
    throw new SnapshotError("Snapshot input must be a JSON string");
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new SnapshotError(`Invalid JSON in snapshot: ${detail}`);
  }

  if (!isPlainObject(parsed)) {
    throw new SnapshotError("Snapshot top-level value must be a JSON object");
  }

  for (const key of TOP_LEVEL_KEYS) {
    if (!Object.hasOwn(parsed, key)) {
      throw new SnapshotError(`Snapshot is missing required key "${key}"`);
    }
  }

  parseUtcDateMs(parsed.as_of, "as_of");
  const as_of = parsed.as_of as string;
  const source = assertString(parsed.source, "source");
  const floor_usd = assertFiniteNumber(parsed.floor_usd, "floor_usd");

  if (!Array.isArray(parsed.protocols)) {
    throw new SnapshotError("protocols must be an array");
  }

  const protocols: SnapshotProtocol[] = [];
  const seenSlugs = new Set<string>();
  for (let i = 0; i < parsed.protocols.length; i++) {
    const protocol = parseProtocol(parsed.protocols[i], i);
    if (seenSlugs.has(protocol.slug)) {
      throw new SnapshotError(`Duplicate protocol slug: "${protocol.slug}"`);
    }
    seenSlugs.add(protocol.slug);
    protocols.push(protocol);
  }

  const watchlist = assertStringArray(parsed.watchlist, "watchlist");
  const seenWatchlistSlugs = new Set<string>();
  for (let i = 0; i < watchlist.length; i++) {
    const slug = watchlist[i];
    if (slug.trim().length === 0) {
      throw new SnapshotError(`watchlist[${i}] must be a non-empty string`);
    }
    if (!seenSlugs.has(slug)) {
      throw new SnapshotError(`watchlist[${i}] references unknown slug: "${slug}"`);
    }
    if (seenWatchlistSlugs.has(slug)) {
      throw new SnapshotError(`watchlist[${i}] has duplicate slug: "${slug}"`);
    }
    seenWatchlistSlugs.add(slug);
  }

  return {
    as_of,
    source,
    floor_usd,
    protocols,
    watchlist,
  };
}

/**
 * Compute whole UTC days elapsed between listedAt and asOf, clamped to >= 0.
 * Returns null if listedAt is null.
 */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) {
    return null;
  }
  const asOfMs = parseUtcDateMs(asOf, "asOf");
  const listedAtMs = parseUtcDateMs(listedAt, "listedAt");
  const days = Math.floor((asOfMs - listedAtMs) / MS_PER_DAY);
  return days < 0 ? 0 : days;
}

/**
 * Returns true if the protocol already has a recorded token identifier (gecko_id or symbol).
 */
export function isRecordedToken(p: SnapshotProtocol): boolean {
  return p.gecko_id !== null || p.symbol !== null;
}

/**
 * Returns true if the protocol has no mcap, gecko_id, or symbol recorded.
 */
export function isPreTokenRecord(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/**
 * Select candidate protocols in input order: watchlist members or eligible pre-token records.
 */
export function candidateProtocols(snapshot: Snapshot): SnapshotProtocol[] {
  const watchlistSet = new Set(snapshot.watchlist);
  return snapshot.protocols.filter(
    (p) =>
      watchlistSet.has(p.slug) ||
      (isPreTokenRecord(p) && p.category !== "CEX" && !VERSIONED_NAME_RE.test(p.name)),
  );
}

/**
 * Compare two slugs in JavaScript UTF-16 code unit order.
 */
export function compareSlug(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
