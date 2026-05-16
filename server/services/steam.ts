import NodeCache from "node-cache";
import { STEAM_CURRENCY_ID } from "../../shared/currency.js";

const priceCache = new NodeCache({ stdTTL: 600, checkperiod: 120 });
const inflight = new Map<string, Promise<number | null>>();

const STEAM_APP_ID = 730;
const RATE_LIMIT_MAX = Number(process.env.STEAM_RATE_LIMIT_MAX) || 120;
const RATE_LIMIT_WINDOW_MS = Number(process.env.STEAM_RATE_LIMIT_WINDOW_MS) || 300_000;
const STEAM_API_KEY = process.env.STEAM_API_KEY?.trim() || "";
const STEAM_FETCH_CONCURRENCY =
  Number(process.env.STEAM_FETCH_CONCURRENCY) > 0
    ? Number(process.env.STEAM_FETCH_CONCURRENCY)
    : 1;
const STEAM_REQUEST_DELAY_MS =
  Number(process.env.STEAM_REQUEST_DELAY_MS) >= 0
    ? Number(process.env.STEAM_REQUEST_DELAY_MS)
    : 400;
const STEAM_FETCH_TIMEOUT_MS =
  Number(process.env.STEAM_FETCH_TIMEOUT_MS) > 0
    ? Number(process.env.STEAM_FETCH_TIMEOUT_MS)
    : 8_000;
const STEAM_429_COOLDOWN_MS =
  Number(process.env.STEAM_429_COOLDOWN_MS) > 0
    ? Number(process.env.STEAM_429_COOLDOWN_MS)
    : 5 * 60_000;

let bulkMap: Map<string, number> | null = null;
let bulkLoadedAt = 0;
const BULK_TTL_MS = 30 * 60 * 1000;

/** After 429, skip all Steam requests until this time (fail fast). */
let steamBackoffUntil = 0;

/** Sliding-window counter — never blocks waiting for a slot. */
const requestTimestamps: number[] = [];

export type PriceSource = "cache" | "bulk_api" | "community_market";

export function isSteamTemporarilyDisabled(): boolean {
  return Date.now() < steamBackoffUntil;
}

function tripSteamBackoff(reason: string): void {
  steamBackoffUntil = Date.now() + STEAM_429_COOLDOWN_MS;
  console.warn(
    `Steam skipped until ${new Date(steamBackoffUntil).toISOString()} (${reason})`
  );
}

export function getPriceConfig() {
  return {
    hasApiKey: Boolean(STEAM_API_KEY),
    rateLimitMax: RATE_LIMIT_MAX,
    rateLimitWindowMs: RATE_LIMIT_WINDOW_MS,
    fetchConcurrency: STEAM_FETCH_CONCURRENCY,
    requestDelayMs: STEAM_REQUEST_DELAY_MS,
    fetchTimeoutMs: STEAM_FETCH_TIMEOUT_MS,
    backoffUntil: steamBackoffUntil > Date.now() ? steamBackoffUntil : null,
    bulkLoaded: bulkMap !== null,
    bulkAgeMs: bulkMap ? Date.now() - bulkLoadedAt : null,
    recentRequests: requestTimestamps.length,
  };
}

function delay(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

interface PriceOverview {
  success: boolean;
  lowest_price?: string;
  median_price?: string;
}

function parsePrice(priceStr?: string): number | null {
  if (!priceStr) return null;
  let cleaned = priceStr.replace(/[^\d.,]/g, "").trim();
  if (!cleaned) return null;
  if (cleaned.includes(",")) {
    cleaned = cleaned.replace(/\./g, "").replace(",", ".");
  }
  const val = parseFloat(cleaned);
  return isNaN(val) ? null : val;
}

function cacheKey(marketHashName: string): string {
  return `c${STEAM_CURRENCY_ID}:${marketHashName}`;
}

function readCache(marketHashName: string): number | null | undefined {
  if (!priceCache.has(cacheKey(marketHashName))) return undefined;
  return priceCache.get<number>(cacheKey(marketHashName)) ?? null;
}

function writeCache(marketHashName: string, price: number | null, ttl = 600) {
  priceCache.set(cacheKey(marketHashName), price, price ?? 60);
}

/** Returns false when local window is full — never waits. */
function tryAcquireRateLimitSlot(): boolean {
  const now = Date.now();
  while (requestTimestamps.length > 0 && now - requestTimestamps[0] >= RATE_LIMIT_WINDOW_MS) {
    requestTimestamps.shift();
  }
  if (requestTimestamps.length >= RATE_LIMIT_MAX) return false;
  requestTimestamps.push(Date.now());
  return true;
}

function extractBulkPrices(data: unknown): Map<string, number> {
  const map = new Map<string, number>();
  if (!data || typeof data !== "object") return map;

  const root = data as Record<string, unknown>;
  const result = (root.result ?? root) as Record<string, unknown>;
  const assets = result.assets ?? result.prices ?? result.items;

  if (Array.isArray(assets)) {
    for (const item of assets) {
      if (!item || typeof item !== "object") continue;
      const row = item as Record<string, unknown>;
      const name =
        (row.market_hash_name as string) ||
        (row.market_hash as string) ||
        (row.name as string);
      if (!name) continue;

      let price: number | null = null;
      if (typeof row.price === "number") price = row.price;
      else if (typeof row.lowest_price === "string") price = parsePrice(row.lowest_price);
      else if (typeof row.median_price === "string") price = parsePrice(row.median_price);
      else if (row.prices && typeof row.prices === "object") {
        const p = row.prices as Record<string, number | string>;
        const eur = p.EUR ?? p.EURO ?? p["3"] ?? p["EUR"];
        if (typeof eur === "number") price = eur;
        else if (typeof eur === "string") price = parsePrice(eur);
      }
      if (price != null) map.set(name, price);
    }
  } else if (assets && typeof assets === "object") {
    for (const [name, val] of Object.entries(assets as Record<string, unknown>)) {
      if (typeof val === "number") map.set(name, val);
      else if (typeof val === "string") {
        const p = parsePrice(val);
        if (p != null) map.set(name, p);
      } else if (val && typeof val === "object") {
        const row = val as Record<string, unknown>;
        const p =
          parsePrice(row.lowest_price as string) ??
          parsePrice(row.median_price as string);
        if (p != null) map.set(name, p);
      }
    }
  }

  return map;
}

/** Optional: one Steam Web API call for many prices (needs STEAM_API_KEY). */
async function tryLoadBulkPrices(): Promise<Map<string, number> | null> {
  if (!STEAM_API_KEY || isSteamTemporarilyDisabled()) return bulkMap;
  if (bulkMap && Date.now() - bulkLoadedAt < BULK_TTL_MS) return bulkMap;

  const urls = [
    `https://api.steampowered.com/ISteamEconomy/GetMarketPrices/v1/?key=${STEAM_API_KEY}&appid=${STEAM_APP_ID}&currency=${STEAM_CURRENCY_ID}`,
    `https://api.steampowered.com/ISteamEconomy/GetMarketPrices/v0001/?key=${STEAM_API_KEY}&appid=${STEAM_APP_ID}&currency=${STEAM_CURRENCY_ID}`,
  ];

  for (const url of urls) {
    if (!tryAcquireRateLimitSlot()) return null;

    try {
      const res = await fetch(url, {
        signal: AbortSignal.timeout(STEAM_FETCH_TIMEOUT_MS),
      });
      if (res.status === 429) {
        tripSteamBackoff("bulk API 429");
        return null;
      }
      if (!res.ok) continue;
      const data = await res.json();
      const map = extractBulkPrices(data);
      if (map.size > 0) {
        bulkMap = map;
        bulkLoadedAt = Date.now();
        for (const [hash, price] of map) writeCache(hash, price, 1800);
        console.log(`Steam bulk prices loaded: ${map.size} items (GetMarketPrices)`);
        return map;
      }
    } catch {
      /* try next URL */
    }
  }

  return null;
}

async function fetchCommunityMarketPriceOnce(marketHashName: string): Promise<number | null> {
  if (isSteamTemporarilyDisabled()) return null;
  if (!tryAcquireRateLimitSlot()) return null;
  if (STEAM_REQUEST_DELAY_MS > 0) await delay(STEAM_REQUEST_DELAY_MS);

  const url = new URL("https://steamcommunity.com/market/priceoverview/");
  url.searchParams.set("appid", String(STEAM_APP_ID));
  url.searchParams.set("currency", String(STEAM_CURRENCY_ID));
  url.searchParams.set("market_hash_name", marketHashName);

  try {
    const res = await fetch(url.toString(), {
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(STEAM_FETCH_TIMEOUT_MS),
    });

    if (res.status === 429) {
      tripSteamBackoff(`Community Market 429 (${marketHashName})`);
      return null;
    }

    if (!res.ok) return null;

    const data = (await res.json()) as PriceOverview;
    if (!data.success) return null;

    return parsePrice(data.lowest_price) ?? parsePrice(data.median_price);
  } catch (err) {
    if (err instanceof Error && err.name === "TimeoutError") {
      console.warn(`Steam timeout for ${marketHashName}`);
    }
    return null;
  }
}

async function fetchCommunityMarketPrice(marketHashName: string): Promise<number | null> {
  if (isSteamTemporarilyDisabled()) return null;

  const hit = readCache(marketHashName);
  if (hit !== undefined) return hit;

  const { marketHashLookupCandidates } = await import("../../shared/pricing.js");
  let price: number | null = null;
  for (const candidate of marketHashLookupCandidates(marketHashName)) {
    if (isSteamTemporarilyDisabled()) break;
    price = await fetchCommunityMarketPriceOnce(candidate);
    if (price != null) break;
  }

  writeCache(marketHashName, price, price != null ? 600 : 90);
  return price;
}

async function fetchSteamPrice(marketHashName: string): Promise<number | null> {
  if (isSteamTemporarilyDisabled()) return null;

  const cached = readCache(marketHashName);
  if (cached !== undefined) return cached;

  if (!bulkMap || Date.now() - bulkLoadedAt >= BULK_TTL_MS) {
    await tryLoadBulkPrices();
  }
  if (bulkMap?.has(marketHashName)) {
    const p = bulkMap.get(marketHashName)!;
    writeCache(marketHashName, p);
    return p;
  }

  return fetchCommunityMarketPrice(marketHashName);
}

export function queuePrice(marketHashName: string): Promise<number | null> {
  if (isSteamTemporarilyDisabled()) return Promise.resolve(null);

  const cached = readCache(marketHashName);
  if (cached !== undefined) return Promise.resolve(cached);

  const existing = inflight.get(marketHashName);
  if (existing) return existing;

  const promise = fetchSteamPrice(marketHashName).finally(() => {
    inflight.delete(marketHashName);
  });
  inflight.set(marketHashName, promise);
  return promise;
}

export function getCachedPrice(marketHashName: string): number | null {
  return readCache(marketHashName) ?? null;
}

export function seedKnownPrices(prices: Record<string, number | null | undefined>) {
  for (const [hash, price] of Object.entries(prices)) {
    if (price != null) writeCache(hash, price);
  }
}

export function countUncachedHashes(hashes: string[]): number {
  return [...new Set(hashes)].filter((h) => readCache(h) === undefined).length;
}

export interface SteamPriceFetchOptions {
  maxFetches?: number;
}

async function mapInChunks<T, R>(
  items: T[],
  concurrency: number,
  fn: (item: T) => Promise<R>
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let index = 0;

  async function worker() {
    while (index < items.length) {
      const i = index++;
      results[i] = await fn(items[i]);
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(concurrency, items.length) }, () => worker())
  );
  return results;
}

export async function getPricesForHashes(
  hashes: string[],
  options?: SteamPriceFetchOptions
): Promise<Map<string, number>> {
  const result = new Map<string, number>();
  const unique = [...new Set(hashes)];

  if (isSteamTemporarilyDisabled()) return result;

  if (STEAM_API_KEY && (!bulkMap || Date.now() - bulkLoadedAt >= BULK_TTL_MS)) {
    await tryLoadBulkPrices();
  }

  if (isSteamTemporarilyDisabled()) return result;

  let fetchesLeft = options?.maxFetches ?? Number.POSITIVE_INFINITY;

  const prices = await mapInChunks(unique, STEAM_FETCH_CONCURRENCY, async (hash) => {
    if (isSteamTemporarilyDisabled()) return { hash, price: null as number | null };
    const cached = readCache(hash);
    if (cached !== undefined) return { hash, price: cached };
    if (fetchesLeft <= 0) return { hash, price: null as number | null };
    fetchesLeft--;
    const price = await queuePrice(hash);
    return { hash, price };
  });

  for (const { hash, price } of prices) {
    if (price !== null) result.set(hash, price);
  }

  return result;
}
