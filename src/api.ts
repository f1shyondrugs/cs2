import type { OutcomeResult, Skin, TradeUpInput, TradeUpResult } from "../shared/types";
import { buildMarketHashName } from "../shared/tradeup";
import type { PriceQuote, PriceSourceId } from "../shared/pricing";
import {
  floatListingBounds,
  priceLookupKey,
  wearTierLimitsForFloat,
} from "../shared/pricing";
import {
  TRADEUP_INPUT_RARITIES,
  getRarityStyle,
  rarityIdFromDisplayName,
} from "../shared/rarities";
import type { PriceSourceMeta } from "./components/PriceSettings";

export { TRADEUP_INPUT_RARITIES, getRarityStyle, rarityIdFromDisplayName };

export const RARITIES = TRADEUP_INPUT_RARITIES.map((r) => ({
  ...r,
  ...getRarityStyle(r.id),
}));

export interface PriceConfigResponse {
  hasApiKey: boolean;
  cs2shConfigured: boolean;
  sources: PriceSourceMeta[];
  usdEurRate: number;
}

async function readJson<T>(res: Response): Promise<T> {
  const text = await res.text();
  if (!text.trim()) {
    throw new Error(
      res.ok
        ? "Empty response from server — try restarting the dev server"
        : `Request failed (${res.status})`
    );
  }
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error(
      res.ok
        ? "Invalid JSON from server — try restarting the dev server"
        : `Request failed (${res.status})`
    );
  }
}

export async function fetchPriceConfig(): Promise<PriceConfigResponse> {
  const res = await fetch("/api/prices/config");
  if (!res.ok) throw new Error("Failed to load price config");
  return readJson(res);
}

export async function searchSkins(q: string, rarity?: string): Promise<Skin[]> {
  const params = new URLSearchParams({ q, limit: "30" });
  if (rarity) params.set("rarity", rarity);
  const res = await fetch(`/api/skins/search?${params}`);
  if (!res.ok) throw new Error("Search failed");
  return readJson(res);
}

export type PriceBatchItem = {
  key: string;
  marketHashName: string;
  float?: number;
  minFloat?: number;
  maxFloat?: number;
  skinMin?: number;
  skinMax?: number;
  wearMin?: number;
  wearMax?: number;
  /** Outcomes must use sell side (max across markets incl. Steam). */
  priceSide?: "buy" | "sell";
};

export function outcomeToPriceBatchItem(o: OutcomeResult): PriceBatchItem {
  const wear = wearTierLimitsForFloat(
    o.predictedFloat,
    o.min_float,
    o.max_float,
    o.predictedWear
  );
  const bounds = floatListingBounds(
    o.predictedFloat,
    o.min_float,
    o.max_float,
    undefined,
    o.predictedWear
  );
  return {
    key: priceLookupKey(o.marketHashName, o.predictedFloat),
    marketHashName: o.marketHashName,
    float: o.predictedFloat,
    minFloat: bounds.min,
    maxFloat: bounds.max,
    skinMin: o.min_float,
    skinMax: o.max_float,
    wearMin: wear.min,
    wearMax: wear.max,
    priceSide: "sell",
  };
}

export function slotToPriceBatchItem(
  skin: Skin,
  wear: string,
  float: number,
  stattrak: boolean
): PriceBatchItem {
  const marketHashName = buildMarketHashName(skin.name, wear, stattrak);
  const wearLimits = wearTierLimitsForFloat(float, skin.min_float, skin.max_float, wear);
  const bounds = floatListingBounds(float, skin.min_float, skin.max_float, undefined, wear);
  return {
    key: priceLookupKey(marketHashName, float),
    marketHashName,
    float,
    minFloat: bounds.min,
    maxFloat: bounds.max,
    skinMin: skin.min_float,
    skinMax: skin.max_float,
    wearMin: wearLimits.min,
    wearMax: wearLimits.max,
    priceSide: "buy",
  };
}

export async function fetchPricesBatch(
  items: PriceBatchItem[],
  sources?: PriceSourceId[]
): Promise<{ prices: Record<string, number | null>; quotes: Record<string, PriceQuote> }> {
  if (!items.length) return { prices: {}, quotes: {} };
  const res = await fetch("/api/prices/batch", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ items, sources }),
    signal: AbortSignal.timeout(90_000),
  });
  if (!res.ok) {
    const err = await readJson<{ error?: string }>(res).catch(() => ({}));
    throw new Error((err as { error?: string }).error ?? "Price fetch failed");
  }
  const data = await readJson<{ prices?: Record<string, number | null>; quotes?: Record<string, PriceQuote> }>(res);
  return { prices: data.prices ?? {}, quotes: data.quotes ?? {} };
}

export async function fetchOutcomeHashes(
  inputs: TradeUpInput[]
): Promise<{ hashes: string[]; items: PriceBatchItem[]; uncached: number }> {
  const res = await fetch("/api/tradeup/outcome-hashes", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ inputs }),
  });
  const data = await readJson<{
    error?: string;
    hashes?: string[];
    items?: PriceBatchItem[];
    uncached?: number;
  }>(res);
  if (!res.ok) throw new Error(data.error ?? "Failed to preview outcomes");
  return {
    hashes: data.hashes ?? [],
    items: data.items ?? [],
    uncached: data.uncached ?? 0,
  };
}

export type TradeupStore = "scanner" | "saved";

export interface StoredTradeupSummary {
  id: number;
  store: TradeupStore;
  contractType: string;
  inputRarity: string;
  outputRarity: string;
  skinName: string;
  collectionName: string;
  stattrak: boolean;
  inputWear: string;
  inputFloat: number;
  inputCost: number | null;
  expectedValue: number | null;
  profit: number | null;
  roi: number | null;
  profitChance: number | null;
  profitChancePercent: number;
  scannedAt: string;
}

export async function syncCombinerSources(sources: PriceSourceId[]): Promise<void> {
  await fetch("/api/combiner/sources", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sources }),
  });
}

export async function listStoredTradeups(params: {
  sort?: "profit" | "roi" | "profit_chance";
  minProfit?: number;
  minRoi?: number;
  minProfitChance?: number;
  maxInputCost?: number;
  rarity?: string;
  q?: string;
  limit?: number;
  offset?: number;
  includeTotal?: boolean;
  source?: "saved" | "scanner";
}): Promise<{
  rows: StoredTradeupSummary[];
  total: number | null;
  limit: number;
  offset: number;
  hasMore: boolean;
}> {
  const sp = new URLSearchParams();
  if (params.sort) sp.set("sort", params.sort);
  if (params.minProfit != null) sp.set("minProfit", String(params.minProfit));
  if (params.minRoi != null) sp.set("minRoi", String(params.minRoi));
  if (params.minProfitChance != null) sp.set("minProfitChance", String(params.minProfitChance));
  if (params.maxInputCost != null) sp.set("maxInputCost", String(params.maxInputCost));
  if (params.rarity) sp.set("rarity", params.rarity);
  if (params.q) sp.set("q", params.q);
  if (params.limit != null) sp.set("limit", String(params.limit));
  if (params.offset != null) sp.set("offset", String(params.offset));
  if (params.includeTotal === false) sp.set("includeTotal", "0");
  sp.set("source", params.source ?? "scanner");
  const res = await fetch(`/api/tradeups?${sp}`);
  if (!res.ok) throw new Error("Failed to load trade-ups");
  return readJson(res);
}

export async function fetchCombinerStatus(): Promise<{
  running: boolean;
  cycle: number;
  done: number;
  total: number;
  stored: number;
  pricingMode?: string;
  phase?: "uniform" | "mixed";
}> {
  const res = await fetch("/api/combiner/status");
  if (!res.ok) return { running: false, cycle: 0, done: 0, total: 0, stored: 0 };
  return readJson(res);
}

export async function saveTradeUp(
  result: TradeUpResult,
  inputs: TradeUpInput[]
): Promise<{ ok: true; id: number }> {
  const res = await fetch("/api/tradeups/save", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ result, inputs }),
  });
  const data = await readJson<{ ok?: boolean; id?: number; error?: string }>(res);
  if (!res.ok) throw new Error(data.error ?? "Failed to save trade-up");
  return data as { ok: true; id: number };
}

export async function deleteSavedTradeup(id: number): Promise<void> {
  const res = await fetch(`/api/tradeups/${id}?store=saved`, { method: "DELETE" });
  const data = await readJson<{ ok?: boolean; error?: string }>(res);
  if (!res.ok) throw new Error(data.error ?? "Failed to remove saved trade-up");
}

export async function loadStoredTradeup(
  id: number,
  store: TradeupStore
): Promise<{
  slots: import("./types/slot").SlotState[];
  contractSize: number;
  result: TradeUpResult;
}> {
  const res = await fetch(`/api/tradeups/${id}/load?store=${store}`);
  const data = await readJson<{
    error?: string;
    slots: import("./types/slot").SlotState[];
    contractSize: number;
    result: TradeUpResult;
  }>(res);
  if (!res.ok) throw new Error(data.error ?? "Failed to load trade-up");
  return data;
}

export async function calculateTradeUp(
  inputs: TradeUpInput[],
  knownQuotes?: Record<string, PriceQuote>,
  sources?: PriceSourceId[]
): Promise<TradeUpResult & { steamFetchesNeeded?: number; quotes?: Record<string, PriceQuote> }> {
  const res = await fetch("/api/tradeup/calculate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ inputs, knownQuotes, sources }),
    signal: AbortSignal.timeout(130_000),
  });
  const data = await readJson<
    TradeUpResult & { error?: string; steamFetchesNeeded?: number; quotes?: Record<string, PriceQuote> }
  >(res);
  if (!res.ok) throw new Error(data.error ?? "Calculation failed");
  return data;
}
