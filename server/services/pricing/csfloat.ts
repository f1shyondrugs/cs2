import NodeCache from "node-cache";
import {
  clampFloatRange,
  clampSkinFloat,
  DEFAULT_FLOAT_LISTING_TOLERANCE,
  marketHashLookupCandidates,
} from "../../../shared/pricing.js";

const listCache = new NodeCache({ stdTTL: 600, checkperiod: 120 });
const listingCache = new NodeCache({ stdTTL: 300, checkperiod: 60 });

const CSFLOAT_API_KEY = process.env.CSFLOAT_API_KEY?.trim() || "";
const LISTINGS_CONCURRENCY =
  Number(process.env.CSFLOAT_LISTINGS_CONCURRENCY) > 0
    ? Number(process.env.CSFLOAT_LISTINGS_CONCURRENCY)
    : 4;
const FLOAT_TOLERANCE =
  Number(process.env.FLOAT_PRICE_TOLERANCE) > 0
    ? Number(process.env.FLOAT_PRICE_TOLERANCE)
    : DEFAULT_FLOAT_LISTING_TOLERANCE;

const USD_EUR =
  Number(process.env.USD_EUR_RATE) > 0 ? Number(process.env.USD_EUR_RATE) : 0.93;

let loadPromise: Promise<Map<string, number>> | null = null;

async function loadPriceList(): Promise<Map<string, number>> {
  const cached = listCache.get<Map<string, number>>("eur");
  if (cached) return cached;

  const res = await fetch("https://csfloat.com/api/v1/listings/price-list", {
    headers: { "User-Agent": "CS2-TradeUp-Calculator/1.0" },
  });
  if (!res.ok) throw new Error(`CSFloat price-list HTTP ${res.status}`);

  const rows = (await res.json()) as {
    market_hash_name: string;
    min_price: number;
  }[];

  const map = new Map<string, number>();
  for (const row of rows) {
    if (!row.market_hash_name || row.min_price == null) continue;
    map.set(row.market_hash_name, (row.min_price / 100) * USD_EUR);
  }

  listCache.set("eur", map, 600);
  console.log(`CSFloat price list loaded: ${map.size} items (USD→EUR ×${USD_EUR})`);
  return map;
}

export function ensureCsfloatPricesLoaded(): Promise<Map<string, number>> {
  if (!loadPromise) {
    loadPromise = loadPriceList().catch((err) => {
      loadPromise = null;
      throw err;
    });
  }
  return loadPromise;
}

export function getCsfloatPrice(
  map: Map<string, number>,
  marketHashName: string
): number | null {
  for (const candidate of marketHashLookupCandidates(marketHashName)) {
    const hit = map.get(candidate);
    if (hit != null) return hit;
  }
  return null;
}

interface ListingHit {
  priceEur: number;
  floatValue: number;
}

let listingQueue: Promise<void> = Promise.resolve();
let listingActive = 0;

function withListingSlot<T>(fn: () => Promise<T>): Promise<T> {
  const run = async () => {
    while (listingActive >= LISTINGS_CONCURRENCY) {
      await new Promise((r) => setTimeout(r, 25));
    }
    listingActive++;
    try {
      return await fn();
    } finally {
      listingActive--;
    }
  };
  const p = listingQueue.then(run, run);
  listingQueue = p.then(
    () => undefined,
    () => undefined
  );
  return p;
}

async function fetchListingsInRange(
  marketHashName: string,
  minFloat: number,
  maxFloat: number,
  wearMin: number,
  wearMax: number,
  skinMin: number,
  skinMax: number,
  side: "buy" | "sell" = "buy",
  limit = 40
): Promise<ListingHit[]> {
  const range = clampFloatRange(
    minFloat,
    maxFloat,
    Math.max(skinMin, wearMin),
    Math.min(skinMax, wearMax)
  );
  const cacheKey = `list|${marketHashName}|${range.min.toFixed(8)}|${range.max.toFixed(8)}|${side}`;
  const cached = listingCache.get<ListingHit[]>(cacheKey);
  if (cached) return cached;

  const hits: ListingHit[] = [];

  const sortAttempts = side === "sell" ? ["highest_price", "lowest_price"] : ["lowest_price"];

  for (const name of marketHashLookupCandidates(marketHashName)) {
    for (const sort of sortAttempts) {
      const url = new URL("https://csfloat.com/api/v1/listings");
      url.searchParams.set("market_hash_name", name);
      url.searchParams.set("min_float", String(range.min));
      url.searchParams.set("max_float", String(range.max));
      url.searchParams.set("sort_by", sort);
      url.searchParams.set("type", "buy_now");
      url.searchParams.set("limit", String(Math.min(limit, 50)));

      const headers: Record<string, string> = {
        "User-Agent": "CS2-TradeUp-Calculator/1.0",
      };
      if (CSFLOAT_API_KEY) headers.Authorization = CSFLOAT_API_KEY;

      try {
        const res = await fetch(url, { headers });
        if (!res.ok) continue;

        const rows = (await res.json()) as {
          price?: number;
          item?: { float_value?: number };
        }[];
        if (!Array.isArray(rows)) continue;

        for (const row of rows) {
          const f = row.item?.float_value;
          if (row.price == null || row.price <= 0 || f == null || !Number.isFinite(f)) continue;
          if (f < range.min - 1e-9 || f > range.max + 1e-9) continue;
          if (f < skinMin - 1e-9 || f > skinMax + 1e-9) continue;
          hits.push({ priceEur: (row.price / 100) * USD_EUR, floatValue: f });
        }
        if (hits.length) break;
      } catch {
        /* try next */
      }
    }
    if (hits.length) break;
  }

  listingCache.set(cacheKey, hits, hits.length ? 300 : 90);
  return hits;
}

function pickListingInRange(
  hits: ListingHit[],
  side: "buy" | "sell"
): ListingHit | null {
  if (!hits.length) return null;
  let best = hits[0];
  for (let i = 1; i < hits.length; i++) {
    if (side === "buy") {
      if (hits[i].priceEur < best.priceEur) best = hits[i];
    } else if (hits[i].priceEur > best.priceEur) {
      best = hits[i];
    }
  }
  return best;
}

export interface CsfloatFloatPriceResult {
  price: number | null;
  floatPrice?: import("../../../shared/pricing.js").FloatPriceInfo;
}

/**
 * Lowest buy-now in [searchMin, searchMax] (clamped to skin bounds).
 * Falls back to bulk wear-tier price if no listings or no API key.
 */
export async function getCsfloatPriceForFloat(
  bulkMap: Map<string, number>,
  marketHashName: string,
  targetFloat: number,
  searchMin: number,
  searchMax: number,
  skinMin: number,
  skinMax: number,
  useListings = true,
  side: "buy" | "sell" = "buy",
  wearMin?: number,
  wearMax?: number
): Promise<CsfloatFloatPriceResult> {
  const wMin = wearMin ?? skinMin;
  const wMax = wearMax ?? skinMax;
  const target = clampSkinFloat(targetFloat, wMin, wMax);
  const tight = clampFloatRange(searchMin, searchMax, wMin, wMax);
  const bulk = getCsfloatPrice(bulkMap, marketHashName);

  if (!useListings || !CSFLOAT_API_KEY) {
    return Promise.resolve({
      price: bulk,
      floatPrice: bulk != null
        ? {
            kind: "fallback",
            targetFloat: target,
            searchMin: tight.min,
            searchMax: tight.max,
            note: CSFLOAT_API_KEY
              ? "Wear-tier CSFloat price (listings disabled)"
              : "Wear-tier CSFloat price — set CSFLOAT_API_KEY for float-filtered listings",
          }
        : undefined,
    });
  }

  return withListingSlot(async () => {
  const tryRange = async (min: number, max: number) => {
    const hits = await fetchListingsInRange(
      marketHashName,
      min,
      max,
      wMin,
      wMax,
      skinMin,
      skinMax,
      side
    );
    return pickListingInRange(hits, side);
  };

  let listing = await tryRange(tight.min, tight.max);

  if (!listing) {
    const t = FLOAT_TOLERANCE * 2;
    const wide = clampFloatRange(target - t, target + t * 0.35, wMin, wMax);
    if (wide.min !== tight.min || wide.max !== tight.max) {
      listing = await tryRange(wide.min, wide.max);
    }
  }

  if (listing) {
    return {
      price: listing.priceEur,
      floatPrice: {
        kind: "listing",
        targetFloat: target,
        searchMin: tight.min,
        searchMax: tight.max,
        matchedFloat: listing.floatValue,
        note:
          side === "sell"
            ? `Highest listing float ${listing.floatValue.toFixed(6)} in ${tight.min.toFixed(4)}–${tight.max.toFixed(4)}`
            : `Lowest listing float ${listing.floatValue.toFixed(6)} in ${tight.min.toFixed(4)}–${tight.max.toFixed(4)}`,
      },
    };
  }

  return {
    price: bulk,
    floatPrice: {
      kind: "fallback",
      targetFloat: target,
      searchMin: tight.min,
      searchMax: tight.max,
      note: `No listing in ${tight.min.toFixed(4)}–${tight.max.toFixed(4)} — using wear-tier price`,
    },
  };
  });
}
