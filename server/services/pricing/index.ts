import type { FloatPriceInfo, PriceQuote, PriceSourceId } from "../../../shared/pricing.js";
import {
  PRICE_SOURCE_CATALOG,
  DEFAULT_ENABLED_SOURCES,
  floatListingBounds,
  pickBestBuyPrice,
  pickBestSellPrice,
  pickFloatListingBuyPrice,
  pickFloatListingSellPrice,
  pickHighestPrice,
  pickLowestPrice,
  type PriceLookupItem,
} from "../../../shared/pricing.js";
import {
  getPricesForHashes as getSteamPrices,
  getCachedPrice,
  seedKnownPrices,
  countUncachedHashes,
  getPriceConfig as getSteamPriceConfig,
} from "../steam.js";
import {
  ensureCsfloatPricesLoaded,
  getCsfloatPrice,
  getCsfloatPriceForFloat,
} from "./csfloat.js";
import { fetchCs2shPrices, isCs2shConfigured } from "./cs2sh.js";
import { dedupeLookupItems } from "./lookups.js";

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
    description:
      s.id === "csfloat"
        ? "Lowest buy-now in your float range (listings API + key)"
        : COMING_SOON_SOURCES.has(s.id)
          ? "Coming soon"
          : s.description,
  }));
}

export function getPriceConfig() {
  return {
    ...getSteamPriceConfig(),
    csfloatLoaded: true,
    cs2shConfigured: isCs2shConfigured(),
    sources: getPriceSourcesMeta(),
    usdEurRate: Number(process.env.USD_EUR_RATE) > 0 ? Number(process.env.USD_EUR_RATE) : 0.93,
    floatListingTolerance:
      Number(process.env.FLOAT_PRICE_TOLERANCE) > 0
        ? Number(process.env.FLOAT_PRICE_TOLERANCE)
        : 0.012,
  };
}

export { seedKnownPrices, countUncachedHashes, getCachedPrice };

function buildQuote(
  item: PriceLookupItem,
  bySource: Partial<Record<PriceSourceId, number | null>>,
  floatPrice?: FloatPriceInfo
): PriceQuote {
  const hasFloat = item.float != null;
  const forSell = item.priceSide === "sell";
  const lowest = pickLowestPrice(bySource);
  const highest = pickHighestPrice(bySource);
  const buy = forSell
    ? pickBestBuyPrice(bySource)
    : hasFloat
      ? pickFloatListingBuyPrice(bySource)
      : pickBestBuyPrice(bySource);
  /** Outcomes: best sell = highest price across all markets (incl. Steam wear-tier). */
  const sell = forSell
    ? pickBestSellPrice(bySource)
    : hasFloat
      ? pickFloatListingSellPrice(bySource)
      : pickBestSellPrice(bySource);
  const range =
    item.minFloat != null && item.maxFloat != null
      ? { min: item.minFloat, max: item.maxFloat }
      : item.float != null &&
          item.skinMin != null &&
          item.skinMax != null
        ? floatListingBounds(item.float, item.skinMin, item.skinMax)
        : undefined;

  return {
    marketHashName: item.marketHashName,
    targetFloat: item.float,
    floatRange: range,
    floatPrice,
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
  maxSteamFetches?: number;
  /** Combiner: skip per-float CSFloat listing calls (bulk wear-tier only). */
  csfloatFloatListings?: boolean;
}

export async function getQuotesForLookups(
  items: PriceLookupItem[],
  enabledSources?: string[],
  options?: QuoteFetchOptions
): Promise<Map<string, PriceQuote>> {
  const sources = normalizeSources(enabledSources);
  const unique = dedupeLookupItems(items);
  const quotes = new Map<string, PriceQuote>();
  const useFloatListings = options?.csfloatFloatListings !== false;

  const floatItems = unique.filter(
    (i) =>
      i.float != null &&
      i.minFloat != null &&
      i.maxFloat != null &&
      i.skinMin != null &&
      i.skinMax != null
  );
  const hashOnly = unique.filter((i) => i.float == null);
  const names = [...new Set(unique.map((i) => i.marketHashName))];

  const byKey = new Map<string, Partial<Record<PriceSourceId, number | null>>>();
  const floatInfoByKey = new Map<string, FloatPriceInfo>();
  for (const item of unique) byKey.set(item.key, {});

  const wantsSteam = sources.includes("steam");
  const wantsCsfloat = sources.includes("csfloat");
  const cs2shSources = sources.filter((s) => s === "skinport" || s === "buff");

  const steamPromise = wantsSteam
    ? getSteamPrices(names, { maxFetches: options?.maxSteamFetches })
    : Promise.resolve(new Map<string, number>());

  const csfloatBulkPromise = wantsCsfloat ? ensureCsfloatPricesLoaded() : Promise.resolve(new Map());

  const [steamMap, cfBulk] = await Promise.all([steamPromise, csfloatBulkPromise]);

  if (wantsSteam) {
    for (const item of unique) {
      byKey.get(item.key)!.steam = steamMap.get(item.marketHashName) ?? null;
    }
  }

  if (wantsCsfloat) {
    for (const item of hashOnly) {
      byKey.get(item.key)!.csfloat = getCsfloatPrice(cfBulk, item.marketHashName);
    }
    await Promise.all(
      floatItems.map((item) =>
        withFloatCsfloat(item, cfBulk, useFloatListings, byKey, floatInfoByKey)
      )
    );
  }

  if (cs2shSources.length) {
    const cs2sh = await fetchCs2shPrices(names, cs2shSources);
    for (const item of unique) {
      const partial = cs2sh.get(item.marketHashName);
      if (partial) Object.assign(byKey.get(item.key)!, partial);
    }
  }

  for (const item of unique) {
    quotes.set(item.key, buildQuote(item, byKey.get(item.key)!, floatInfoByKey.get(item.key)));
  }

  return quotes;
}

async function withFloatCsfloat(
  item: PriceLookupItem,
  cfBulk: Map<string, number>,
  useListings: boolean,
  byKey: Map<string, Partial<Record<PriceSourceId, number | null>>>,
  floatInfoByKey: Map<string, FloatPriceInfo>
): Promise<void> {
  try {
    const result = await getCsfloatPriceForFloat(
      cfBulk,
      item.marketHashName,
      item.float!,
      item.minFloat!,
      item.maxFloat!,
      item.skinMin!,
      item.skinMax!,
      useListings,
      item.priceSide === "sell" ? "sell" : "buy",
      item.wearMin,
      item.wearMax
    );
    byKey.get(item.key)!.csfloat = result.price;
    if (result.floatPrice) floatInfoByKey.set(item.key, result.floatPrice);
  } catch {
    byKey.get(item.key)!.csfloat = getCsfloatPrice(cfBulk, item.marketHashName);
  }
}

export async function getQuotesForHashes(
  hashes: string[],
  enabledSources?: string[],
  options?: QuoteFetchOptions
): Promise<Map<string, PriceQuote>> {
  const items = [...new Set(hashes)].map((marketHashName) => ({
    key: marketHashName,
    marketHashName,
  }));
  return getQuotesForLookups(items, enabledSources, options);
}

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
