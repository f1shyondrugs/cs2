import type { Skin, TradeUpInput, TradeUpResult } from "../shared/types";
import type { PriceQuote, PriceSourceId } from "../shared/pricing";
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

export async function fetchPriceConfig(): Promise<PriceConfigResponse> {
  const res = await fetch("/api/prices/config");
  if (!res.ok) throw new Error("Failed to load price config");
  return res.json();
}

export async function searchSkins(q: string, rarity?: string): Promise<Skin[]> {
  const params = new URLSearchParams({ q, limit: "30" });
  if (rarity) params.set("rarity", rarity);
  const res = await fetch(`/api/skins/search?${params}`);
  if (!res.ok) throw new Error("Search failed");
  return res.json();
}

export async function fetchPricesBatch(
  hashes: string[],
  sources?: PriceSourceId[]
): Promise<{ prices: Record<string, number | null>; quotes: Record<string, PriceQuote> }> {
  const unique = [...new Set(hashes)].filter(Boolean);
  if (!unique.length) return { prices: {}, quotes: {} };
  const res = await fetch("/api/prices/batch", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ hashes: unique, sources }),
    signal: AbortSignal.timeout(130_000),
  });
  if (!res.ok) return { prices: {}, quotes: {} };
  const data = await res.json();
  return { prices: data.prices ?? {}, quotes: data.quotes ?? {} };
}

export async function fetchOutcomeHashes(
  inputs: TradeUpInput[]
): Promise<{ hashes: string[]; uncached: number }> {
  const res = await fetch("/api/tradeup/outcome-hashes", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ inputs }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? "Failed to preview outcomes");
  return data;
}

export interface StoredTradeupSummary {
  id: number;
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
  ids?: number[];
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
  if (params.ids?.length) sp.set("ids", params.ids.join(","));
  const res = await fetch(`/api/tradeups?${sp}`);
  if (!res.ok) throw new Error("Failed to load trade-ups");
  return res.json();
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
  return res.json();
}

export async function loadStoredTradeup(id: number): Promise<{
  slots: import("./types/slot").SlotState[];
  contractSize: number;
  result: TradeUpResult;
}> {
  const res = await fetch(`/api/tradeups/${id}/load`);
  const data = await res.json();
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
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? "Calculation failed");
  return data;
}
