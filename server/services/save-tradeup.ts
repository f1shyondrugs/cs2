import type { TradeUpInput, TradeUpResult } from "../../shared/types.js";
import { contractFingerprint } from "../../shared/combiner.js";
import { formatMixedLabel, mixedContractFingerprint } from "../../shared/combiner-mixes.js";
import { hasCompleteTradeUpPricing } from "../../shared/tradeup-pricing.js";
import { upsertSavedTradeup, upsertScannerTradeup, type TradeupRow } from "../db.js";

export function calculatorContractFingerprint(
  inputs: TradeUpInput[],
  result: TradeUpResult
): string {
  const size = result.contractSize;
  const sameSkin =
    inputs.length === size &&
    inputs.every(
      (i) =>
        i.skinId === inputs[0].skinId &&
        i.wear === inputs[0].wear &&
        Math.abs(i.float - inputs[0].float) < 1e-6 &&
        Boolean(i.stattrak) === Boolean(inputs[0].stattrak)
    );

  if (sameSkin) {
    return `calc|${contractFingerprint(inputs[0].skinId, inputs[0].wear, inputs[0].float, inputs[0].stattrak ?? false)}`;
  }

  const parts = [...inputs]
    .reduce((map, inp) => {
      map.set(inp.skinId, (map.get(inp.skinId) ?? 0) + 1);
      return map;
    }, new Map<string, number>());

  const wear = inputs[0]?.wear ?? "Field-Tested";
  const float =
    inputs.reduce((s, i) => s + i.float, 0) / Math.max(inputs.length, 1);
  const stattrak = inputs.some((i) => i.stattrak);

  return `calc|${mixedContractFingerprint(
    [...parts.entries()].map(([skinId, count]) => ({ skinId, count })),
    wear,
    float,
    stattrak
  )}`;
}

export function metaFromCalculator(
  result: TradeUpResult,
  inputs: TradeUpInput[]
): {
  fingerprint: string;
  skinName: string;
  collectionName: string;
  wear: string;
  float: number;
  stattrak: boolean;
} {
  const fingerprint = calculatorContractFingerprint(inputs, result);
  const uniform =
    result.collectionBreakdown.length === 1 &&
    result.collectionBreakdown[0].count === result.contractSize;
  const mixLabel = formatMixedLabel(result.collectionBreakdown);
  const wear = inputs[0]?.wear ?? "Field-Tested";
  const float =
    inputs.reduce((s, i) => s + i.float, 0) / Math.max(inputs.length, 1);
  const stattrak = inputs.some((i) => i.stattrak);

  return {
    fingerprint,
    skinName: uniform ? result.inputs[0].name : `Mixed · ${mixLabel}`,
    collectionName: uniform ? result.inputs[0].collectionName : mixLabel,
    wear,
    float,
    stattrak,
  };
}

export function saveTradeUpResult(
  result: TradeUpResult,
  meta: {
    fingerprint: string;
    skinName: string;
    collectionName: string;
    wear: string;
    float: number;
    stattrak: boolean;
  }
): number | null {
  if (!hasCompleteTradeUpPricing(result)) return null;

  const row: Omit<TradeupRow, "id" | "scanned_at"> = {
    job_id: null,
    fingerprint: meta.fingerprint,
    contract_type: result.contractType,
    input_rarity: result.inputRarity,
    output_rarity: result.outputRarity,
    skin_name: meta.skinName,
    collection_name: meta.collectionName,
    stattrak: meta.stattrak ? 1 : 0,
    input_wear: meta.wear,
    input_float: meta.float,
    avg_normalized: result.averageNormalizedFloat,
    input_cost: result.inputCost,
    expected_value: result.expectedValue,
    profit: result.profit,
    roi: result.roi,
    profit_chance: result.profitChance,
    result_json: JSON.stringify(result),
  };

  return upsertScannerTradeup(row);
}

export function saveSavedTradeUpResult(
  result: TradeUpResult,
  meta: {
    fingerprint: string;
    skinName: string;
    collectionName: string;
    wear: string;
    float: number;
    stattrak: boolean;
  }
): number | null {
  if (!hasCompleteTradeUpPricing(result)) return null;

  const row: Omit<TradeupRow, "id" | "scanned_at"> = {
    job_id: null,
    fingerprint: meta.fingerprint,
    contract_type: result.contractType,
    input_rarity: result.inputRarity,
    output_rarity: result.outputRarity,
    skin_name: meta.skinName,
    collection_name: meta.collectionName,
    stattrak: meta.stattrak ? 1 : 0,
    input_wear: meta.wear,
    input_float: meta.float,
    avg_normalized: result.averageNormalizedFloat,
    input_cost: result.inputCost,
    expected_value: result.expectedValue,
    profit: result.profit,
    roi: result.roi,
    profit_chance: result.profitChance,
    result_json: JSON.stringify(result),
  };

  return upsertSavedTradeup(row);
}

export function saveCalculatorTradeUp(
  result: TradeUpResult,
  inputs: TradeUpInput[]
): number | null {
  return saveSavedTradeUpResult(result, metaFromCalculator(result, inputs));
}
