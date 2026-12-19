import type { CacheStore } from "./ports.js";

/** NESO publishes new settlement periods every 30 minutes. */
export const NESO_CACHE_TTL_SECONDS = 30 * 60;

/** Electricity Maps refreshes hourly; also covers the zone list, since it's Electricity Maps data too. */
export const ELECTRICITY_MAPS_CACHE_TTL_SECONDS = 60 * 60;

/** NESO sends Elexon a new surplus forecast hourly. */
export const BMRS_CACHE_TTL_SECONDS = 60 * 60;

/** NESO refreshes the 14-day wind forecast hourly. */
export const NESO_WIND_CACHE_TTL_SECONDS = 60 * 60;

const EXPIRES_AT_HEADER = "X-Cache-Expires-At";

/**
 * The earliest expiry among the cache entries something was built from. Without it, caching the
 * result for a full TTL would add that TTL on top of the age its inputs already have.
 */
export interface Freshness {
  expiresAt: number;
}

export function newFreshness(): Freshness {
  return { expiresAt: Infinity };
}

/**
 * Tells the caller how long the response stays fresh, so their own caching doesn't add to its age.
 * `Expires` is what the grid-aware package reads: it's readable cross-origin, and unlike `max-age`
 * it stays correct when the browser replays the response from its cache.
 */
export function withCacheHeaders(response: Response): Response {
  const expiresAt = response.headers.get(EXPIRES_AT_HEADER);
  if (!expiresAt) return response;
  const out = new Response(response.body, response);
  const maxAge = Math.max(0, Math.floor((Number(expiresAt) - Date.now()) / 1000));
  // private: one URL can resolve to different places for different visitors.
  out.headers.set("Cache-Control", `private, max-age=${maxAge}`);
  out.headers.set("Expires", new Date(Number(expiresAt)).toUTCString());
  out.headers.delete(EXPIRES_AT_HEADER);
  return out;
}

/** Returns the cached response for `cacheKey`, or runs `handler` and caches its result if it succeeded. */
export async function withEdgeCache(
  cacheKey: string,
  ttlSeconds: number,
  store: CacheStore,
  handler: () => Promise<Response>,
  inputs: Freshness = newFreshness(),
): Promise<Response> {
  const cached = await store.get(cacheKey);
  if (cached) return cached;

  const response = await handler();
  // Read after handler(), which is what fills `inputs` in.
  const ttl = Math.min(ttlSeconds, Math.floor((inputs.expiresAt - Date.now()) / 1000));
  if (response.ok) {
    response.headers.set(EXPIRES_AT_HEADER, String(Date.now() + Math.max(ttl, 0) * 1000));
    if (ttl > 0) await store.set(cacheKey, response.clone(), ttl);
  }
  return response;
}

/**
 * Caches a JSON value through withEdgeCache, for upstream data that many requests share.
 * `usedBy` tracks whatever is built from the value, and `inputs` whatever `load` reads.
 */
export async function cachedJson<T>(
  cacheKey: string,
  ttlSeconds: number,
  store: CacheStore,
  load: () => Promise<T>,
  usedBy: Freshness,
  inputs?: Freshness,
): Promise<T> {
  const response = await withEdgeCache(
    cacheKey,
    ttlSeconds,
    store,
    async () => new Response(JSON.stringify(await load()), { status: 200 }),
    inputs,
  );
  const expiresAt = Number(response.headers.get(EXPIRES_AT_HEADER) ?? Infinity);
  usedBy.expiresAt = Math.min(usedBy.expiresAt, expiresAt);
  return (await response.json()) as T;
}
