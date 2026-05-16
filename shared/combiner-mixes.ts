import type { Skin, TradeUpInput } from "./types.js";
import { getContractSize } from "./contract.js";
import { isCombinableSkin } from "./combiner.js";
import { RARITY_CHAIN } from "./tradeup.js";

export interface CollectionRep {
  collectionId: string;
  collectionName: string;
  skin: Skin;
}

export interface MixPart {
  rep: CollectionRep;
  count: number;
}

/** One combinable skin per collection at a given input rarity (stable pick). */
export function representativesForRarity(
  skins: Skin[],
  rarityId: string
): CollectionRep[] {
  const byCol = new Map<string, CollectionRep>();
  for (const skin of skins) {
    if (skin.rarity.id !== rarityId) continue;
    if (!isCombinableSkin(skin)) continue;
    const col = skin.collections[0];
    if (!col) continue;
    const existing = byCol.get(col.id);
    if (!existing || skin.name < existing.skin.name) {
      byCol.set(col.id, {
        collectionId: col.id,
        collectionName: col.name,
        skin,
      });
    }
  }
  const sorted = [...byCol.values()].sort((a, b) =>
    a.collectionName.localeCompare(b.collectionName)
  );
  const maxCols =
    Number(process.env.COMBINER_MIX_MAX_COLLECTIONS) > 0
      ? Number(process.env.COMBINER_MIX_MAX_COLLECTIONS)
      : 32;
  return sorted.slice(0, maxCols);
}

export function buildMixedContract(
  parts: MixPart[],
  wear: string,
  float: number,
  stattrak: boolean
): TradeUpInput[] {
  const inputs: TradeUpInput[] = [];
  for (const { rep, count } of parts) {
    for (let i = 0; i < count; i++) {
      inputs.push({
        skinId: rep.skin.id,
        wear,
        float,
        stattrak,
      });
    }
  }
  return inputs;
}

export function mixedContractFingerprint(
  parts: { skinId: string; count: number }[],
  wear: string,
  float: number,
  stattrak: boolean
): string {
  const key = [...parts]
    .sort((a, b) => a.skinId.localeCompare(b.skinId) || a.count - b.count)
    .map((p) => `${p.skinId}:${p.count}`)
    .join("+");
  return `mix|${key}|${wear}|${float.toFixed(4)}|${stattrak ? 1 : 0}`;
}

export function formatMixedLabel(
  breakdown: { collectionName: string; count: number }[]
): string {
  return [...breakdown]
    .sort((a, b) => b.count - a.count || a.collectionName.localeCompare(b.collectionName))
    .map((b) => `${b.count}× ${b.collectionName}`)
    .join(" + ");
}

/** All 1..size-1 splits between two collections. */
export function* enumeratePairMixes(
  reps: CollectionRep[],
  contractSize: number
): Generator<MixPart[]> {
  for (let i = 0; i < reps.length; i++) {
    for (let j = i + 1; j < reps.length; j++) {
      for (let a = 1; a < contractSize; a++) {
        yield [
          { rep: reps[i], count: a },
          { rep: reps[j], count: contractSize - a },
        ];
      }
    }
  }
}

/** One input from each of the first N collections (10-way or 5-way diversity). */
export function buildDecupleMix(
  reps: CollectionRep[],
  contractSize: number
): MixPart[] | null {
  if (reps.length < contractSize) return null;
  return reps.slice(0, contractSize).map((rep) => ({ rep, count: 1 }));
}

export function stattrakModesForReps(reps: CollectionRep[]): boolean[] {
  const anySt = reps.some((r) => r.skin.stattrak);
  return anySt ? [false, true] : [false];
}

/** Rarities used for mixed contract enumeration (each tier → next tier trade-up). */
export const MIX_INPUT_RARITIES = [...RARITY_CHAIN];

export function countMixedContractTasks(skins: Skin[]): number {
  let n = 0;
  for (const rarityId of MIX_INPUT_RARITIES) {
    const reps = representativesForRarity(skins, rarityId);
    if (reps.length < 2) continue;
    const size = getContractSize(rarityId);
    const pairSplits = (reps.length * (reps.length - 1)) / 2 * (size - 1);
    const decuple = reps.length >= size ? 1 : 0;
    const stModes = stattrakModesForReps(reps).length;
    n += (pairSplits + decuple) * stModes;
  }
  return n;
}
