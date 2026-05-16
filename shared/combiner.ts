import type { Skin, TradeUpInput } from "./types.js";
import { getContractSize } from "./contract.js";

/** Options for the background combiner worker (not display filters). */
export interface CombineOptions {
  wear?: string;
  stattrakMode?: "both" | "normal" | "stattrak";
  priceSources?: string[];
}

export function defaultFloatForWear(wear: string): number {
  const map: Record<string, number> = {
    "Factory New": 0.03,
    "Minimal Wear": 0.1,
    "Field-Tested": 0.2,
    "Well-Worn": 0.4,
    "Battle-Scarred": 0.55,
  };
  return map[wear] ?? 0.2;
}

export function buildUniformContract(
  skin: Skin,
  wear: string,
  float: number,
  stattrak: boolean
): TradeUpInput[] {
  const size = getContractSize(skin.rarity.id);
  return Array.from({ length: size }, () => ({
    skinId: skin.id,
    wear,
    float,
    stattrak,
  }));
}

export function contractFingerprint(
  skinId: string,
  wear: string,
  float: number,
  stattrak: boolean
): string {
  return `${skinId}|${wear}|${float.toFixed(4)}|${stattrak ? 1 : 0}`;
}

export function isCombinableSkin(skin: Skin): boolean {
  if (skin.souvenir || skin.name.startsWith("★")) return false;
  if (!skin.collections?.length || !skin.wears?.length) return false;
  return true;
}

export function stattrakFlags(
  skin: Skin,
  mode: CombineOptions["stattrakMode"]
): boolean[] {
  if (!skin.stattrak) return [false];
  if (mode === "stattrak") return [true];
  if (mode === "normal") return [false];
  return [false, true];
}

/** Pick wear: fixed option, or first available (usually FT). */
export function resolveWear(skin: Skin, fixedWear?: string): string {
  if (fixedWear && skin.wears.some((w) => w.name === fixedWear)) return fixedWear;
  const ft = skin.wears.find((w) => w.name === "Field-Tested");
  return ft?.name ?? skin.wears[0]?.name ?? "Field-Tested";
}
