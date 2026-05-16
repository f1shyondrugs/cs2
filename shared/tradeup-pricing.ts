import type { TradeUpResult } from "./types.js";

/** True when every input and outcome has a positive market price. */
export function hasCompleteTradeUpPricing(result: TradeUpResult): boolean {
  if (result.inputCost <= 0) return false;
  if (!result.inputs.length || !result.outcomes.length) return false;
  if (result.inputs.some((i) => i.price == null || i.price <= 0)) return false;
  if (result.outcomes.some((o) => o.price == null || o.price <= 0)) return false;
  if (result.expectedValue <= 0) return false;
  return true;
}
