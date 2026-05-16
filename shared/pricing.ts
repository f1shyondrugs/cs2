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

export interface PriceQuote {
  marketHashName: string;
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

/** Alternate market hashes to try (vanilla knives, etc.) */
export function marketHashLookupCandidates(marketHashName: string): string[] {
  const out = [marketHashName];
  const bare = marketHashName.replace(/^StatTrak™\s+/, "");
  if (isVanillaKnifeOrGlove(bare)) {
    const stripped = marketHashName.replace(/ \([^)]+\)$/, "");
    if (stripped !== marketHashName) out.push(stripped);
  }
  return [...new Set(out)];
}
