import { buildMarketHashName } from "../../../shared/tradeup.js";
import type { TradeUpInput, TradeUpResult } from "../../../shared/types.js";
import type { Skin } from "../../../shared/types.js";
import {
  floatListingBounds,
  priceLookupKey,
  wearTierLimitsForFloat,
  type PriceLookupItem,
} from "../../../shared/pricing.js";

const FLOAT_TOLERANCE =
  Number(process.env.FLOAT_PRICE_TOLERANCE) > 0
    ? Number(process.env.FLOAT_PRICE_TOLERANCE)
    : undefined;

export function dedupeLookupItems(items: PriceLookupItem[]): PriceLookupItem[] {
  const byKey = new Map<string, PriceLookupItem>();
  for (const item of items) {
    if (!byKey.has(item.key)) byKey.set(item.key, item);
  }
  return [...byKey.values()];
}

export function buildInputLookupItems(
  inputs: TradeUpInput[],
  skinsById: Map<string, Skin>
): PriceLookupItem[] {
  const items: PriceLookupItem[] = [];
  for (const inp of inputs) {
    const skin = skinsById.get(inp.skinId);
    if (!skin) continue;
    const marketHashName = buildMarketHashName(skin.name, inp.wear, inp.stattrak ?? false);
    const wear = wearTierLimitsForFloat(
      inp.float,
      skin.min_float,
      skin.max_float,
      inp.wear
    );
    const bounds = floatListingBounds(
      inp.float,
      skin.min_float,
      skin.max_float,
      FLOAT_TOLERANCE,
      inp.wear
    );
    items.push({
      key: priceLookupKey(marketHashName, inp.float),
      marketHashName,
      float: inp.float,
      minFloat: bounds.min,
      maxFloat: bounds.max,
      skinMin: skin.min_float,
      skinMax: skin.max_float,
      wearMin: wear.min,
      wearMax: wear.max,
      priceSide: "buy",
    });
  }
  return items;
}

export function buildOutcomeLookupItems(draft: TradeUpResult): PriceLookupItem[] {
  return draft.outcomes.map((o) => {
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
      FLOAT_TOLERANCE,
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
  });
}

export function buildTradeUpLookupItems(
  inputs: TradeUpInput[],
  skinsById: Map<string, Skin>,
  draft: TradeUpResult
): PriceLookupItem[] {
  return dedupeLookupItems([
    ...buildInputLookupItems(inputs, skinsById),
    ...buildOutcomeLookupItems(draft),
  ]);
}
