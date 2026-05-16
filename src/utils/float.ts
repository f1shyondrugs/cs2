import { normalizeFloat, floatToWear } from "../../shared/tradeup";
import type { Skin } from "../../shared/types";

/** Full float string for display (trims trailing zeros). */
export function formatFloat(value: number, maxDecimals = 14): string {
  if (!Number.isFinite(value)) return "—";
  const fixed = value.toFixed(maxDecimals);
  return fixed.replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
}

export function wearAbbrev(wear: string): string {
  const map: Record<string, string> = {
    "Factory New": "FN",
    "Minimal Wear": "MW",
    "Field-Tested": "FT",
    "Well-Worn": "WW",
    "Battle-Scarred": "BS",
  };
  return map[wear] ?? wear;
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

const WEAR_BOUNDS: { name: string; min: number; max: number }[] = [
  { name: "Factory New", min: 0, max: 0.07 },
  { name: "Minimal Wear", min: 0.07, max: 0.15 },
  { name: "Field-Tested", min: 0.15, max: 0.38 },
  { name: "Well-Worn", min: 0.38, max: 0.45 },
  { name: "Battle-Scarred", min: 0.45, max: 1 },
];

/** Wear tier for a float, limited to wears this skin can actually have. */
export function wearFromFloat(skin: Skin, float: number): string {
  const clamped = Math.max(skin.min_float, Math.min(skin.max_float, float));
  const available = skin.wears.map((w) => w.name);
  if (available.length === 0) return "Field-Tested";

  const ideal = floatToWear(clamped, skin.min_float, skin.max_float);
  if (available.includes(ideal)) return ideal;

  for (const w of WEAR_BOUNDS) {
    if (clamped >= w.min && clamped < w.max && available.includes(w.name)) {
      return w.name;
    }
  }
  if (clamped >= 0.45 && available.includes("Battle-Scarred")) return "Battle-Scarred";
  return available[available.length - 1];
}

export function slotFloatMetrics(skin: Skin, float: number) {
  const normalized = normalizeFloat(float, skin.min_float, skin.max_float);
  const wear = wearFromFloat(skin, float);
  return {
    normalized,
    normalizedPercent: normalized * 100,
    wear,
  };
}

export function contractAverageNormalized(
  slots: { skin?: Skin; float: number }[]
): number | null {
  const filled = slots.filter((s) => s.skin);
  if (filled.length === 0) return null;
  const sum = filled.reduce(
    (acc, s) =>
      acc + normalizeFloat(s.float, s.skin!.min_float, s.skin!.max_float),
    0
  );
  return sum / filled.length;
}
