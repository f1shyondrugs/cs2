import type { Skin, TradeUpInput, TradeUpResult } from "../../shared/types.js";
import {
  buildUniformContract,
  contractFingerprint,
  defaultFloatForWear,
  isCombinableSkin,
  resolveWear,
  stattrakFlags,
  type CombineOptions,
} from "../../shared/combiner.js";
import {
  buildDecupleMix,
  buildMixedContract,
  countMixedContractTasks,
  enumeratePairMixes,
  formatMixedLabel,
  mixedContractFingerprint,
  MIX_INPUT_RARITIES,
  representativesForRarity,
  stattrakModesForReps,
  type MixPart,
} from "../../shared/combiner-mixes.js";
import { getContractSize } from "../../shared/contract.js";
import { calculateTradeUp, buildMarketHashName } from "../../shared/tradeup.js";
import { hasCompleteTradeUpPricing } from "../../shared/tradeup-pricing.js";
import {
  getSearchableSkins,
  getSkinsById,
  getCollectionsById,
  getGoldPoolsByCollectionId,
} from "./data.js";
import { getQuotesForHashes, normalizeSources } from "./pricing/index.js";
import { upsertTradeup, countTradeups, type TradeupRow } from "../db.js";
import { DEFAULT_ENABLED_SOURCES } from "../../shared/pricing.js";

let loopRunning = false;
let workerOptions: CombineOptions = {
  stattrakMode: "both",
  priceSources: [...DEFAULT_ENABLED_SOURCES],
};

const lastProgress = {
  running: false,
  cycle: 0,
  done: 0,
  total: 0,
  stored: 0,
  pricingMode: "csfloat" as string,
  phase: "uniform" as "uniform" | "mixed",
};

export function isCombining(): boolean {
  return loopRunning;
}

export function getCombineProgress() {
  return { ...lastProgress };
}

export function setCombinerPriceSources(sources: string[]) {
  if (sources.length) {
    workerOptions = { ...workerOptions, priceSources: sources };
  }
}

function draftOutcomeHashes(inputs: TradeUpInput[]): string[] {
  const draft = calculateTradeUp(
    inputs,
    getSkinsById(),
    getCollectionsById(),
    new Map(),
    getGoldPoolsByCollectionId()
  );
  return draft.outcomes.map((o) => o.marketHashName);
}

function inputMarketHashes(inputs: TradeUpInput[]): string[] {
  const skinsById = getSkinsById();
  const hashes: string[] = [];
  for (const inp of inputs) {
    const s = skinsById.get(inp.skinId);
    if (!s) return [];
    hashes.push(buildMarketHashName(s.name, inp.wear, inp.stattrak ?? false));
  }
  return hashes;
}

async function priceAndCalculate(
  inputs: TradeUpInput[],
  sources?: string[]
): Promise<TradeUpResult | null> {
  if (!inputs.length) return null;
  const inputHashes = inputMarketHashes(inputs);
  if (inputHashes.length !== inputs.length) return null;
  const outcomeHashes = draftOutcomeHashes(inputs);
  const allHashes = [...new Set([...inputHashes, ...outcomeHashes])];

  const normalized = normalizeSources(sources);
  // Steam is rate-limited (~190/5min); use CSFloat for background scans when available.
  const useFastPricing = normalized.includes("csfloat");
  lastProgress.pricingMode = useFastPricing ? "csfloat" : normalized.join("+");
  const quotes = await getQuotesForHashes(allHashes, normalized, {
    maxSteamFetches: useFastPricing ? 0 : 12,
  });
  const prices = new Map<string, number>();

  for (const h of inputHashes) {
    const p = quotes.get(h)?.buyPrice;
    if (p != null) prices.set(h, p);
  }
  for (const h of outcomeHashes) {
    const p = quotes.get(h)?.sellPrice;
    if (p != null) prices.set(h, p);
  }

  if (prices.size === 0) return null;

  try {
    const result = calculateTradeUp(
      inputs,
      getSkinsById(),
      getCollectionsById(),
      prices,
      getGoldPoolsByCollectionId()
    );
    for (const inp of result.inputs) {
      const q = quotes.get(inp.marketHashName);
      inp.price = q?.buyPrice ?? inp.price;
      inp.priceSource = q?.buySource ?? null;
    }
    for (const out of result.outcomes) {
      const q = quotes.get(out.marketHashName);
      out.price = q?.sellPrice ?? out.price;
      out.priceSource = q?.sellSource ?? null;
    }
    if (!hasCompleteTradeUpPricing(result)) return null;
    return result;
  } catch {
    return null;
  }
}

function saveResult(
  result: TradeUpResult,
  meta: {
    fingerprint: string;
    skinName: string;
    collectionName: string;
    wear: string;
    float: number;
    stattrak: boolean;
  }
): void {
  if (!hasCompleteTradeUpPricing(result)) return;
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
  upsertTradeup(row);
}

function metaFromResult(
  result: TradeUpResult,
  fingerprint: string,
  wear: string,
  float: number,
  stattrak: boolean
) {
  const uniform =
    result.collectionBreakdown.length === 1 &&
    result.collectionBreakdown[0].count === result.contractSize;
  const mixLabel = formatMixedLabel(result.collectionBreakdown);
  return {
    fingerprint,
    skinName: uniform ? result.inputs[0].name : `Mixed · ${mixLabel}`,
    collectionName: uniform ? result.inputs[0].collectionName : mixLabel,
    wear,
    float,
    stattrak,
  };
}

async function saveMixedParts(
  parts: MixPart[],
  wear: string,
  float: number,
  stattrak: boolean,
  sources?: string[]
): Promise<void> {
  const inputs = buildMixedContract(parts, wear, float, stattrak);
  const result = await priceAndCalculate(inputs, sources);
  if (!result) return;
  const fp = mixedContractFingerprint(
    parts.map((p) => ({ skinId: p.rep.skin.id, count: p.count })),
    wear,
    float,
    stattrak
  );
  saveResult(result, metaFromResult(result, fp, wear, float, stattrak));
}

const CYCLE_PAUSE_MS = Number(process.env.COMBINER_CYCLE_PAUSE_MS) || 30_000;

async function runOneCycle(): Promise<void> {
  const skins = getSearchableSkins().filter(isCombinableSkin);
  const mixedTasks = countMixedContractTasks(skins);
  lastProgress.total = skins.length + mixedTasks;
  lastProgress.done = 0;
  lastProgress.stored = countTradeups();

  const { ensureCsfloatPricesLoaded } = await import("./pricing/csfloat.js");
  await ensureCsfloatPricesLoaded().catch(() => {});

  let done = 0;
  const bump = () => {
    done++;
    lastProgress.done = done;
  };

  lastProgress.phase = "uniform";
  for (let i = 0; i < skins.length; i++) {
    const skin = skins[i];
    const wear = resolveWear(skin, workerOptions.wear);
    const float = defaultFloatForWear(wear);

    for (const stattrak of stattrakFlags(skin, workerOptions.stattrakMode ?? "both")) {
      const inputs = buildUniformContract(skin, wear, float, stattrak);
      const result = await priceAndCalculate(inputs, workerOptions.priceSources);
      if (result) {
        const fp = contractFingerprint(skin.id, wear, float, stattrak);
        saveResult(result, metaFromResult(result, fp, wear, float, stattrak));
        lastProgress.stored = countTradeups();
      }
    }

    bump();
    if (i % 8 === 7) await new Promise((r) => setTimeout(r, 120));
  }

  lastProgress.phase = "mixed";
  for (const rarityId of MIX_INPUT_RARITIES) {
    const reps = representativesForRarity(skins, rarityId);
    if (reps.length < 2) continue;

    const contractSize = getContractSize(rarityId);
    const wear = resolveWear(reps[0].skin, workerOptions.wear);
    const float = defaultFloatForWear(wear);

    for (const stattrak of stattrakModesForReps(reps)) {
      if (workerOptions.stattrakMode === "normal" && stattrak) continue;
      if (workerOptions.stattrakMode === "stattrak" && !stattrak) continue;

      for (const parts of enumeratePairMixes(reps, contractSize)) {
        await saveMixedParts(parts, wear, float, stattrak, workerOptions.priceSources);
        lastProgress.stored = countTradeups();
        bump();
        if (done % 12 === 11) await new Promise((r) => setTimeout(r, 80));
      }

      const decuple = buildDecupleMix(reps, contractSize);
      if (decuple) {
        await saveMixedParts(decuple, wear, float, stattrak, workerOptions.priceSources);
        lastProgress.stored = countTradeups();
        bump();
      }
    }
  }
}

/** Runs forever in the background; filters are display-only on the client. */
export function startCombinerBackground(options?: CombineOptions): void {
  if (loopRunning) {
    if (options?.priceSources?.length) {
      workerOptions = {
        ...workerOptions,
        priceSources: options.priceSources,
        stattrakMode: options.stattrakMode ?? workerOptions.stattrakMode,
        wear: options.wear,
      };
    }
    return;
  }

  if (options) {
    workerOptions = {
      stattrakMode: options.stattrakMode ?? "both",
      priceSources: options.priceSources?.length
        ? options.priceSources
        : [...DEFAULT_ENABLED_SOURCES],
      wear: options.wear,
    };
  }

  loopRunning = true;
  lastProgress.running = true;

  void (async () => {
    console.log(
      `Combiner background started (${getSearchableSkins().filter(isCombinableSkin).length} skins per cycle)`
    );
    while (loopRunning) {
      lastProgress.cycle++;
      try {
        await runOneCycle();
        console.log(
          `Combiner cycle ${lastProgress.cycle} done — ${lastProgress.stored} contracts in database`
        );
      } catch (err) {
        console.error("Combiner cycle error:", err);
      }
      if (loopRunning) {
        await new Promise((r) => setTimeout(r, CYCLE_PAUSE_MS));
      }
    }
    lastProgress.running = false;
  })();
}

export function tradeupRowToLoadPayload(row: TradeupRow): {
  slots: { skinId: string; wear: string; float: number; stattrak: boolean }[];
  contractSize: number;
  result: TradeUpResult;
} {
  const result = JSON.parse(row.result_json) as TradeUpResult;
  const contractSize = result.contractSize;
  const slots = result.inputs.map((inp) => ({
    skinId: inp.skinId,
    wear: inp.wear,
    float: inp.float,
    stattrak: inp.stattrak,
  }));
  return { slots, contractSize, result };
}
