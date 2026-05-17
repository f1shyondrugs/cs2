import type {
  Collection,
  Skin,
  TradeUpInput,
  TradeUpResult,
  OutcomeResult,
  CrateRareItem,
} from "./types.js";
import {
  COVERT_RARITY_ID,
  GOLD_CONTRACT_SIZE,
  STANDARD_CONTRACT_SIZE,
  getContractSize,
  isGoldContract,
} from "./contract.js";
import { priceLookupKey } from "./pricing.js";

export { COVERT_RARITY_ID, GOLD_CONTRACT_SIZE, STANDARD_CONTRACT_SIZE, getContractSize, isGoldContract };

export const RARITY_CHAIN = [
  "rarity_common_weapon",
  "rarity_uncommon_weapon",
  "rarity_rare_weapon",
  "rarity_mythical_weapon",
  "rarity_legendary_weapon",
  "rarity_ancient_weapon",
] as const;

export interface GoldOutcomeCandidate {
  skinId: string;
  name: string;
  image: string;
  rarity: Skin["rarity"];
  min_float: number;
  max_float: number;
  isGlove: boolean;
}

const WEAR_BOUNDS: { name: string; min: number; max: number }[] = [
  { name: "Factory New", min: 0, max: 0.07 },
  { name: "Minimal Wear", min: 0.07, max: 0.15 },
  { name: "Field-Tested", min: 0.15, max: 0.38 },
  { name: "Well-Worn", min: 0.38, max: 0.45 },
  { name: "Battle-Scarred", min: 0.45, max: 1 },
];

export function getNextRarityId(rarityId: string): string | null {
  const idx = RARITY_CHAIN.indexOf(rarityId as (typeof RARITY_CHAIN)[number]);
  if (idx === -1 || idx >= RARITY_CHAIN.length - 1) return null;
  return RARITY_CHAIN[idx + 1];
}

export function normalizeFloat(float: number, min: number, max: number): number {
  if (max <= min) return 0;
  return Math.max(0, Math.min(1, (float - min) / (max - min)));
}

export function denormalizeFloat(normalized: number, min: number, max: number): number {
  return normalized * (max - min) + min;
}

export function floatToWear(float: number, skinMin: number, skinMax: number): string {
  const clamped = Math.max(skinMin, Math.min(skinMax, float));
  for (const w of WEAR_BOUNDS) {
    if (clamped >= w.min && clamped < w.max) return w.name;
  }
  return "Battle-Scarred";
}

export function buildMarketHashName(
  skinName: string,
  wear: string,
  stattrak: boolean
): string {
  const prefix = stattrak ? "StatTrak™ " : "";
  const base = skinName.startsWith("★") && !skinName.includes("|");
  if (base) return `${prefix}${skinName}`.trim();
  return `${prefix}${skinName} (${wear})`;
}

export function wearInRange(wear: string, float: number, min: number, max: number): boolean {
  const predicted = floatToWear(float, min, max);
  return predicted === wear;
}

export function getAvailableWears(skin: Skin): string[] {
  return skin.wears.map((w) => w.name);
}

function enrichGoldCandidate(item: CrateRareItem, skinsById: Map<string, Skin>): GoldOutcomeCandidate | null {
  const full = skinsById.get(item.id);
  const name = full?.name ?? item.name;
  if (!name.startsWith("★")) return null;
  return {
    skinId: item.id,
    name,
    image: full?.image ?? item.image ?? "",
    rarity: full?.rarity ?? item.rarity,
    min_float: full?.min_float ?? 0,
    max_float: full?.max_float ?? 1,
    isGlove: full?.category?.id === "sfui_invpanel_filter_gloves",
  };
}

export function calculateTradeUp(
  inputs: TradeUpInput[],
  skinsById: Map<string, Skin>,
  collectionsById: Map<string, Collection>,
  prices: Map<string, number>,
  goldPoolsByCollectionId?: Map<string, GoldOutcomeCandidate[]>
): TradeUpResult {
  if (!inputs.length) {
    throw new Error("Trade-up requires at least one input skin");
  }

  const firstSkin = skinsById.get(inputs[0].skinId);
  if (!firstSkin) throw new Error(`Unknown skin: ${inputs[0].skinId}`);

  if (isGoldContract(firstSkin.rarity.id)) {
    if (!goldPoolsByCollectionId) {
      throw new Error("Gold trade-up data is not loaded");
    }
    return calculateGoldTradeUp(inputs, skinsById, collectionsById, prices, goldPoolsByCollectionId);
  }

  return calculateStandardTradeUp(inputs, skinsById, collectionsById, prices);
}

function calculateGoldTradeUp(
  inputs: TradeUpInput[],
  skinsById: Map<string, Skin>,
  collectionsById: Map<string, Collection>,
  prices: Map<string, number>,
  goldPoolsByCollectionId: Map<string, GoldOutcomeCandidate[]>
): TradeUpResult {
  const contractSize = GOLD_CONTRACT_SIZE;
  if (inputs.length !== contractSize) {
    throw new Error(`Knife/glove trade-up requires exactly ${contractSize} Covert skins`);
  }

  const inputSkins = inputs.map((inp) => {
    const skin = skinsById.get(inp.skinId);
    if (!skin) throw new Error(`Unknown skin: ${inp.skinId}`);
    return { inp, skin };
  });

  const inputRarityId = inputSkins[0].skin.rarity.id;
  if (!isGoldContract(inputRarityId)) {
    throw new Error("Knife/glove trade-ups require Covert (red) weapon skins");
  }

  const allSameRarity = inputSkins.every((s) => s.skin.rarity.id === inputRarityId);
  if (!allSameRarity) {
    throw new Error("All inputs must be the same rarity tier");
  }

  const stattrak = inputSkins.every((s) => s.inp.stattrak ?? false);

  const collectionCounts = new Map<string, number>();
  let normalizedSum = 0;
  const inputDetails: TradeUpResult["inputs"] = [];
  let inputCost = 0;

  inputSkins.forEach(({ inp, skin }, index) => {
    if (skin.name.startsWith("★")) {
      throw new Error(`${skin.name} is already a knife or glove — use weapon Coverts only`);
    }
    const collections = skin.collections ?? [];
    if (collections.length === 0) {
      throw new Error(`${skin.name} is not from a collection and cannot be used in trade-ups`);
    }
    const colId = collections[0].id;
    const pool = goldPoolsByCollectionId.get(colId);
    if (!pool?.length) {
      throw new Error(
        `${collections[0].name} has no knife/glove trade-up pool (collections like Genesis or Overpass cannot be used)`
      );
    }
    collectionCounts.set(colId, (collectionCounts.get(colId) ?? 0) + 1);
    const normalized = normalizeFloat(inp.float, skin.min_float, skin.max_float);
    normalizedSum += normalized;

    const wear = floatToWear(inp.float, skin.min_float, skin.max_float);
    const hash = buildMarketHashName(skin.name, inp.wear, inp.stattrak ?? false);
    const price = prices.get(priceLookupKey(hash, inp.float)) ?? prices.get(hash) ?? null;
    inputCost += price ?? 0;

    inputDetails.push({
      index,
      skinId: skin.id,
      name: skin.name,
      image: skin.image,
      rarity: skin.rarity,
      collectionName: collections[0].name,
      wear,
      float: inp.float,
      normalizedFloat: normalized,
      normalizedPercent: normalized * 100,
      min_float: skin.min_float,
      max_float: skin.max_float,
      marketHashName: hash,
      price,
      stattrak: inp.stattrak ?? false,
    });
  });

  const avgNormalized = normalizedSum / contractSize;
  const outcomes: OutcomeResult[] = [];
  const collectionBreakdown: TradeUpResult["collectionBreakdown"] = [];

  for (const [collectionId, count] of collectionCounts) {
    const collection = collectionsById.get(collectionId);
    if (!collection) continue;

    const pool = goldPoolsByCollectionId.get(collectionId) ?? [];
    if (!pool.length) continue;

    const collectionChance = count / contractSize;
    collectionBreakdown.push({
      collectionId,
      collectionName: collection.name,
      count,
      chance: collectionChance,
    });

    const skinChance = collectionChance / pool.length;

    for (const outSkin of pool) {
      const predictedFloat = denormalizeFloat(avgNormalized, outSkin.min_float, outSkin.max_float);
      const predictedWear = floatToWear(predictedFloat, outSkin.min_float, outSkin.max_float);
      const outNormalized = normalizeFloat(predictedFloat, outSkin.min_float, outSkin.max_float);
      const outStattrak = stattrak && !outSkin.isGlove;
      const marketHashName = buildMarketHashName(outSkin.name, predictedWear, outStattrak);
      const price =
        prices.get(priceLookupKey(marketHashName, predictedFloat)) ??
        prices.get(marketHashName) ??
        null;

      outcomes.push({
        skinId: outSkin.skinId,
        name: outSkin.name,
        collectionId,
        collectionName: collection.name,
        rarity: outSkin.rarity,
        probability: skinChance,
        predictedFloat,
        predictedWear,
        normalizedFloat: outNormalized,
        normalizedPercent: outNormalized * 100,
        marketHashName,
        image: outSkin.image,
        price,
        profitable: false,
        min_float: outSkin.min_float,
        max_float: outSkin.max_float,
      });
    }
  }

  if (!outcomes.length) {
    throw new Error("No knife or glove outcomes found for these collections");
  }

  return finalizeTradeUpResult({
    contractSize,
    contractType: "gold",
    inputRarity: inputSkins[0].skin.rarity.name,
    outputRarity: "Extraordinary",
    stattrak,
    avgNormalized,
    inputDetails,
    inputCost,
    outcomes,
    collectionBreakdown,
  });
}

function calculateStandardTradeUp(
  inputs: TradeUpInput[],
  skinsById: Map<string, Skin>,
  collectionsById: Map<string, Collection>,
  prices: Map<string, number>
): TradeUpResult {
  const contractSize = STANDARD_CONTRACT_SIZE;
  if (inputs.length !== contractSize) {
    throw new Error(`Trade-up requires exactly ${contractSize} input skins`);
  }

  const inputSkins = inputs.map((inp) => {
    const skin = skinsById.get(inp.skinId);
    if (!skin) throw new Error(`Unknown skin: ${inp.skinId}`);
    return { inp, skin };
  });

  const inputRarityId = inputSkins[0].skin.rarity.id;
  const allSameRarity = inputSkins.every((s) => s.skin.rarity.id === inputRarityId);
  if (!allSameRarity) {
    throw new Error("All inputs must be the same rarity tier");
  }

  const outputRarityId = getNextRarityId(inputRarityId);
  if (!outputRarityId) {
    throw new Error("Use 5 Covert skins for knife/glove trade-ups");
  }

  const stattrak = inputSkins.every((s) => s.inp.stattrak ?? false);

  const collectionCounts = new Map<string, number>();
  let normalizedSum = 0;
  const inputDetails: TradeUpResult["inputs"] = [];
  let inputCost = 0;

  inputSkins.forEach(({ inp, skin }, index) => {
    const collections = skin.collections ?? [];
    if (collections.length === 0) {
      throw new Error(`${skin.name} is not from a collection and cannot be used in collection trade-ups`);
    }
    const colId = collections[0].id;
    collectionCounts.set(colId, (collectionCounts.get(colId) ?? 0) + 1);
    const normalized = normalizeFloat(inp.float, skin.min_float, skin.max_float);
    normalizedSum += normalized;

    const wear = floatToWear(inp.float, skin.min_float, skin.max_float);
    const hash = buildMarketHashName(skin.name, inp.wear, inp.stattrak ?? false);
    const price = prices.get(priceLookupKey(hash, inp.float)) ?? prices.get(hash) ?? null;
    inputCost += price ?? 0;

    inputDetails.push({
      index,
      skinId: skin.id,
      name: skin.name,
      image: skin.image,
      rarity: skin.rarity,
      collectionName: collections[0].name,
      wear,
      float: inp.float,
      normalizedFloat: normalized,
      normalizedPercent: normalized * 100,
      min_float: skin.min_float,
      max_float: skin.max_float,
      marketHashName: hash,
      price,
      stattrak: inp.stattrak ?? false,
    });
  });

  const avgNormalized = normalizedSum / contractSize;
  const outcomes: OutcomeResult[] = [];
  const collectionBreakdown: TradeUpResult["collectionBreakdown"] = [];

  for (const [collectionId, count] of collectionCounts) {
    const collection = collectionsById.get(collectionId);
    if (!collection) continue;

    const collectionChance = count / contractSize;
    collectionBreakdown.push({
      collectionId,
      collectionName: collection.name,
      count,
      chance: collectionChance,
    });

    const outputSkins = collection.contains.filter((s) => s.rarity.id === outputRarityId);

    if (outputSkins.length === 0) continue;

    const skinChance = collectionChance / outputSkins.length;

    for (const outSkin of outputSkins) {
      const fullSkin = skinsById.get(outSkin.id);
      const minF = fullSkin?.min_float ?? 0;
      const maxF = fullSkin?.max_float ?? 1;
      const predictedFloat = denormalizeFloat(avgNormalized, minF, maxF);
      const predictedWear = floatToWear(predictedFloat, minF, maxF);
      const outNormalized = normalizeFloat(predictedFloat, minF, maxF);
      const marketHashName = buildMarketHashName(outSkin.name, predictedWear, stattrak);
      const price =
        prices.get(priceLookupKey(marketHashName, predictedFloat)) ??
        prices.get(marketHashName) ??
        null;

      outcomes.push({
        skinId: outSkin.id,
        name: outSkin.name,
        collectionId,
        collectionName: collection.name,
        rarity: outSkin.rarity,
        probability: skinChance,
        predictedFloat,
        predictedWear,
        normalizedFloat: outNormalized,
        normalizedPercent: outNormalized * 100,
        marketHashName,
        image: outSkin.image,
        price,
        profitable: false,
        min_float: minF,
        max_float: maxF,
      });
    }
  }

  return finalizeTradeUpResult({
    contractSize,
    contractType: "standard",
    inputRarity: inputSkins[0].skin.rarity.name,
    outputRarity:
      outcomes[0]?.rarity.name ??
      collectionsById.values().next().value?.contains.find((s) => s.rarity.id === outputRarityId)
        ?.rarity.name ??
      "Unknown",
    stattrak,
    avgNormalized,
    inputDetails,
    inputCost,
    outcomes,
    collectionBreakdown,
  });
}

function finalizeTradeUpResult(params: {
  contractSize: number;
  contractType: "standard" | "gold";
  inputRarity: string;
  outputRarity: string;
  stattrak: boolean;
  avgNormalized: number;
  inputDetails: TradeUpResult["inputs"];
  inputCost: number;
  outcomes: OutcomeResult[];
  collectionBreakdown: TradeUpResult["collectionBreakdown"];
}): TradeUpResult {
  const {
    contractSize,
    contractType,
    inputRarity,
    outputRarity,
    stattrak,
    avgNormalized,
    inputDetails,
    inputCost,
    outcomes: rawOutcomes,
    collectionBreakdown,
  } = params;

  const outcomes = [...rawOutcomes].sort((a, b) => b.probability - a.probability);

  for (const o of outcomes) {
    o.profitable = o.price != null && o.price > inputCost;
  }

  const expectedValue = outcomes.reduce((sum, o) => sum + o.probability * (o.price ?? 0), 0);
  const profit = expectedValue - inputCost;
  const roi = inputCost > 0 ? (profit / inputCost) * 100 : 0;
  const profitChance = outcomes.reduce(
    (sum, o) => sum + (o.profitable ? o.probability : 0),
    0
  );

  return {
    contractSize,
    contractType,
    inputRarity,
    outputRarity,
    stattrak,
    averageNormalizedFloat: avgNormalized,
    averageNormalizedPercent: avgNormalized * 100,
    inputs: inputDetails,
    inputCost,
    expectedValue,
    profit,
    roi,
    profitChance,
    profitChancePercent: profitChance * 100,
    outcomes,
    collectionBreakdown,
  };
}
