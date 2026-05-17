/** Marketplace IDs used for price lookups */
export type PriceSourceId =
  | "steam"
  | "csfloat"
  | "skinport"
  | "csmoney"
  | "skinmonkey"
  | "buff";

export interface PriceSourceInfo {
  id: PriceSourceId;
  name: string;
  description: string;
}

export const PRICE_SOURCE_CATALOG: PriceSourceInfo[] = [
  {
    id: "steam",
    name: "Steam Market",
    description: "Official Community Market (EUR)",
  },
  {
    id: "csfloat",
    name: "CSFloat",
    description: "Lowest buy-now listing (converted to EUR)",
  },
  {
    id: "skinport",
    name: "Skinport",
    description: "Lowest ask via CS2.SH (needs API key on server)",
  },
  {
    id: "buff",
    name: "Buff163",
    description: "Lowest ask via CS2.SH (needs API key on server)",
  },
  {
    id: "csmoney",
    name: "CS.Money",
    description: "Coming soon",
  },
  {
    id: "skinmonkey",
    name: "SkinMonkey",
    description: "No public price API — coming later",
  },
];

export const DEFAULT_ENABLED_SOURCES: PriceSourceId[] = ["steam", "csfloat"];

/** Default ± window for CSFloat listing float filter (absolute). */
export const DEFAULT_FLOAT_LISTING_TOLERANCE = 0.012;

/** Global CS2 wear float caps (before skin min/max). */
export const WEAR_FLOAT_LIMITS: { name: string; min: number; max: number }[] = [
  { name: "Factory New", min: 0, max: 0.07 },
  { name: "Minimal Wear", min: 0.07, max: 0.15 },
  { name: "Field-Tested", min: 0.15, max: 0.38 },
  { name: "Well-Worn", min: 0.38, max: 0.45 },
  { name: "Battle-Scarred", min: 0.45, max: 1 },
];

export interface PriceLookupItem {
  key: string;
  marketHashName: string;
  /** Target float for this contract slot / outcome. */
  float?: number;
  /** Listing search min (inclusive), clamped to skin range. */
  minFloat?: number;
  /** Listing search max (inclusive), clamped to skin range. */
  maxFloat?: number;
  skinMin?: number;
  skinMax?: number;
  /** Wear-tier float cap (e.g. FT 0.15–0.38) — listings never search outside this. */
  wearMin?: number;
  wearMax?: number;
  /** buy = cheapest listing in range; sell = highest (outcomes). */
  priceSide?: "buy" | "sell";
}

export type FloatPriceKind = "listing" | "fallback";

export interface FloatPriceInfo {
  kind: FloatPriceKind;
  targetFloat: number;
  searchMin: number;
  searchMax: number;
  matchedFloat?: number;
  note: string;
}

export interface PriceQuote {
  marketHashName: string;
  targetFloat?: number;
  floatRange?: { min: number; max: number };
  floatPrice?: FloatPriceInfo;
  bySource: Partial<Record<PriceSourceId, number | null>>;
  /** Min across markets — each market already uses its own lowest listing */
  lowestPrice: number | null;
  lowestSource: PriceSourceId | null;
  /** Max across markets — each market already uses its own lowest listing */
  highestPrice: number | null;
  highestSource: PriceSourceId | null;
  /** Best buy: cheapest market’s lowest listing */
  buyPrice: number | null;
  buySource: PriceSourceId | null;
  /** Best sell: highest market’s lowest listing (sell where price is better) */
  sellPrice: number | null;
  sellSource: PriceSourceId | null;
  /** @deprecated Use buyPrice or sellPrice */
  price: number | null;
  source: PriceSourceId | null;
}

/** Cheapest place to buy (lowest per market → min across markets). */
export function pickBestBuyPrice(
  bySource: Partial<Record<PriceSourceId, number | null>>
): { price: number | null; source: PriceSourceId | null } {
  return pickLowestPrice(bySource);
}

/** Best place to sell (lowest per market → max across markets). */
export function pickBestSellPrice(
  bySource: Partial<Record<PriceSourceId, number | null>>
): { price: number | null; source: PriceSourceId | null } {
  return pickHighestPrice(bySource);
}

export function pickLowestPrice(
  bySource: Partial<Record<PriceSourceId, number | null>>
): { price: number | null; source: PriceSourceId | null } {
  let price: number | null = null;
  let source: PriceSourceId | null = null;
  for (const [id, val] of Object.entries(bySource) as [PriceSourceId, number | null][]) {
    if (val == null || val <= 0) continue;
    if (price == null || val < price) {
      price = val;
      source = id;
    }
  }
  return { price, source };
}

export function pickHighestPrice(
  bySource: Partial<Record<PriceSourceId, number | null>>
): { price: number | null; source: PriceSourceId | null } {
  let price: number | null = null;
  let source: PriceSourceId | null = null;
  for (const [id, val] of Object.entries(bySource) as [PriceSourceId, number | null][]) {
    if (val == null || val <= 0) continue;
    if (price == null || val > price) {
      price = val;
      source = id;
    }
  }
  return { price, source };
}

export function isVanillaKnifeOrGlove(name: string): boolean {
  return name.startsWith("★") && !name.includes("|");
}

export function priceLookupKey(marketHashName: string, float?: number | null): string {
  if (float == null || !Number.isFinite(float)) return marketHashName;
  return `${marketHashName}|f${float.toFixed(8)}`;
}

export function clampSkinFloat(value: number, skinMin: number, skinMax: number): number {
  return Math.max(skinMin, Math.min(skinMax, value));
}

export function clampFloatRange(
  min: number,
  max: number,
  skinMin: number,
  skinMax: number
): { min: number; max: number } {
  const lo = Math.max(skinMin, Math.min(min, max));
  const hi = Math.min(skinMax, Math.max(min, max));
  if (hi < lo) {
    const point = clampSkinFloat((min + max) / 2, skinMin, skinMax);
    return { min: point, max: point };
  }
  return { min: lo, max: hi };
}

/**
 * Wear-tier float span for a value (e.g. FT → 0.15–0.38), intersected with skin range.
 */
export function wearTierLimitsForFloat(
  targetFloat: number,
  skinMin: number,
  skinMax: number,
  wearName?: string
): { min: number; max: number } {
  if (wearName) {
    const named = WEAR_FLOAT_LIMITS.find((w) => w.name === wearName);
    if (named) {
      return {
        min: Math.max(skinMin, named.min),
        max: Math.min(skinMax, named.max),
      };
    }
  }
  const clamped = clampSkinFloat(targetFloat, skinMin, skinMax);
  for (const w of WEAR_FLOAT_LIMITS) {
    if (clamped >= w.min && clamped < w.max) {
      return {
        min: Math.max(skinMin, w.min),
        max: Math.min(skinMax, w.max),
      };
    }
  }
  return { min: skinMin, max: skinMax };
}

/**
 * CSFloat min_float / max_float window: target ± tolerance, capped to wear tier (not full skin 0–1).
 */
export function floatListingBounds(
  targetFloat: number,
  skinMin = 0,
  skinMax = 1,
  tolerance = DEFAULT_FLOAT_LISTING_TOLERANCE,
  wearName?: string
): { min: number; max: number } {
  const tier = wearTierLimitsForFloat(targetFloat, skinMin, skinMax, wearName);
  const t = Math.max(0, tolerance);
  const target = clampSkinFloat(targetFloat, tier.min, tier.max);
  return clampFloatRange(target - t, target + t * 0.35, tier.min, tier.max);
}

const FLOAT_LISTING_SOURCES = new Set<PriceSourceId>(["csfloat", "skinport", "buff"]);

/** Buy: float-filtered markets only (Steam is wear-tier, not per-float). */
export function pickFloatListingBuyPrice(
  bySource: Partial<Record<PriceSourceId, number | null>>
): { price: number | null; source: PriceSourceId | null } {
  const filtered: Partial<Record<PriceSourceId, number | null>> = {};
  for (const [id, val] of Object.entries(bySource) as [PriceSourceId, number | null][]) {
    if (FLOAT_LISTING_SOURCES.has(id)) filtered[id] = val;
  }
  return pickLowestPrice(filtered);
}

export function pickFloatListingSellPrice(
  bySource: Partial<Record<PriceSourceId, number | null>>
): { price: number | null; source: PriceSourceId | null } {
  const filtered: Partial<Record<PriceSourceId, number | null>> = {};
  for (const [id, val] of Object.entries(bySource) as [PriceSourceId, number | null][]) {
    if (FLOAT_LISTING_SOURCES.has(id)) filtered[id] = val;
  }
  return pickHighestPrice(filtered);
}

export function marketHashLookupCandidates(marketHashName: string): string[] {
  const out = [marketHashName];
  const bare = marketHashName.replace(/^StatTrak™\s+/, "");
  if (isVanillaKnifeOrGlove(bare)) {
    const stripped = marketHashName.replace(/ \([^)]+\)$/, "");
    if (stripped !== marketHashName) out.push(stripped);
  }
  return [...new Set(out)];
}
