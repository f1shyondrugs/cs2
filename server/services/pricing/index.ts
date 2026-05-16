import type { PriceQuote, PriceSourceId } from "../../../shared/pricing.js";
import {
  PRICE_SOURCE_CATALOG,
  DEFAULT_ENABLED_SOURCES,
  pickBestBuyPrice,
  pickBestSellPrice,
  pickHighestPrice,
  pickLowestPrice,
} from "../../../shared/pricing.js";
import {
  getPricesForHashes as getSteamPrices,
  getCachedPrice,
  seedKnownPrices,
  countUncachedHashes,
  getPriceConfig as getSteamPriceConfig,
} from "../steam.js";
import { ensureCsfloatPricesLoaded, getCsfloatPrice } from "./csfloat.js";
import { fetchCs2shPrices, isCs2shConfigured } from "./cs2sh.js";
const VALID_SOURCES = new Set(PRICE_SOURCE_CATALOG.map((s) => s.id));
const COMING_SOON_SOURCES = new Set<PriceSourceId>(["csmoney", "skinmonkey"]);

export function normalizeSources(sources?: string[]): PriceSourceId[] {
  if (!sources?.length) return [...DEFAULT_ENABLED_SOURCES];
  const out = sources.filter((s): s is PriceSourceId => VALID_SOURCES.has(s as PriceSourceId));
  return out.length ? out : [...DEFAULT_ENABLED_SOURCES];
}

export function getPriceSourcesMeta() {
  return PRICE_SOURCE_CATALOG.map((s) => ({
    ...s,
    available:
      COMING_SOON_SOURCES.has(s.id)
        ? false
        : s.id === "steam" ||
          s.id === "csfloat" ||
          ((s.id === "skinport" || s.id === "buff") && isCs2shConfigured()) ||
          false,
    description: COMING_SOON_SOURCES.has(s.id) ? "Coming soon" : s.description,
  }));
}

export function getPriceConfig() {
  return {
    ...getSteamPriceConfig(),
    csfloatLoaded: true,
    cs2shConfigured: isCs2shConfigured(),
    sources: getPriceSourcesMeta(),
    usdEurRate: Number(process.env.USD_EUR_RATE) > 0 ? Number(process.env.USD_EUR_RATE) : 0.93,
  };
}

export { seedKnownPrices, countUncachedHashes, getCachedPrice };

function buildQuote(hash: string, bySource: Partial<Record<PriceSourceId, number | null>>): PriceQuote {
  const lowest = pickLowestPrice(bySource);
  const highest = pickHighestPrice(bySource);
  const buy = pickBestBuyPrice(bySource);
  const sell = pickBestSellPrice(bySource);
  return {
    marketHashName: hash,
    bySource,
    lowestPrice: lowest.price,
    lowestSource: lowest.source,
    highestPrice: highest.price,
    highestSource: highest.source,
    buyPrice: buy.price,
    buySource: buy.source,
    sellPrice: sell.price,
    sellSource: sell.source,
    price: buy.price,
    source: buy.source,
  };
}

export interface QuoteFetchOptions {
  /** Max new Steam Community Market lookups this call (cache hits don't count). */
  maxSteamFetches?: number;
}

export async function getQuotesForHashes(
  hashes: string[],
  enabledSources?: string[],
  options?: QuoteFetchOptions
): Promise<Map<string, PriceQuote>> {
  const sources = normalizeSources(enabledSources);
  const unique = [...new Set(hashes)];
  const quotes = new Map<string, PriceQuote>();

  const byHash: Map<string, Partial<Record<PriceSourceId, number | null>>> = new Map();
  for (const h of unique) byHash.set(h, {});

  const wantsSteam = sources.includes("steam");
  const wantsCsfloat = sources.includes("csfloat");
  const cs2shSources = sources.filter((s) => s === "skinport" || s === "buff");

  const steamPromise = wantsSteam
    ? getSteamPrices(unique, { maxFetches: options?.maxSteamFetches })
    : Promise.resolve(new Map<string, number>());

  const csfloatPromise = wantsCsfloat
    ? ensureCsfloatPricesLoaded()
        .then((cfMap) => {
          for (const hash of unique) {
            byHash.get(hash)!.csfloat = getCsfloatPrice(cfMap, hash);
          }
        })
        .catch((err) => {
          console.warn("CSFloat prices unavailable:", err);
          for (const hash of unique) byHash.get(hash)!.csfloat = null;
        })
    : Promise.resolve();

  const [steamMap] = await Promise.all([steamPromise, csfloatPromise]);

  if (wantsSteam) {
    for (const [hash, price] of steamMap) {
      byHash.get(hash)!.steam = price;
    }
    for (const hash of unique) {
      if (byHash.get(hash)!.steam === undefined) {
        byHash.get(hash)!.steam = null;
      }
    }
  }

  if (cs2shSources.length) {
    const cs2sh = await fetchCs2shPrices(unique, cs2shSources);
    for (const [hash, partial] of cs2sh) {
      Object.assign(byHash.get(hash)!, partial);
    }
  }

  for (const hash of unique) {
    quotes.set(hash, buildQuote(hash, byHash.get(hash)!));
  }

  return quotes;
}

/** Legacy: flat EUR map using best price from default sources */
export async function getBestPricesForHashes(
  hashes: string[],
  enabledSources?: string[]
): Promise<Map<string, number>> {
  const quotes = await getQuotesForHashes(hashes, enabledSources);
  const out = new Map<string, number>();
  for (const [hash, q] of quotes) {
    if (q.price != null) out.set(hash, q.price);
  }
  return out;
}
