import type { PriceSourceId } from "../../shared/pricing";
import { DEFAULT_ENABLED_SOURCES, PRICE_SOURCE_CATALOG } from "../../shared/pricing";

const STORAGE_KEY = "cs2-tradeup-price-sources";
const PANEL_OPEN_KEY = "cs2-tradeup-price-settings-open";

const VALID_SOURCE_IDS = new Set(PRICE_SOURCE_CATALOG.map((s) => s.id));

function isValidSourceId(id: string): id is PriceSourceId {
  return VALID_SOURCE_IDS.has(id as PriceSourceId);
}

/** User's saved market selection (may include sources that are temporarily unavailable). */
export function loadEnabledSources(): PriceSourceId[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [...DEFAULT_ENABLED_SOURCES];
    const parsed = JSON.parse(raw) as string[];
    if (!Array.isArray(parsed)) return [...DEFAULT_ENABLED_SOURCES];
    const valid = parsed.filter(
      (id): id is PriceSourceId =>
        isValidSourceId(id) && id !== "csmoney" && id !== "skinmonkey"
    );
    return valid.length ? valid : [...DEFAULT_ENABLED_SOURCES];
  } catch {
    return [...DEFAULT_ENABLED_SOURCES];
  }
}

export function saveEnabledSources(sources: PriceSourceId[]): void {
  try {
    const valid = sources.filter(isValidSourceId);
    if (!valid.length) return;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(valid));
  } catch {
    /* private mode / quota */
  }
}

export function loadPriceSettingsOpen(): boolean {
  try {
    return localStorage.getItem(PANEL_OPEN_KEY) === "1";
  } catch {
    return false;
  }
}

export function savePriceSettingsOpen(open: boolean): void {
  try {
    localStorage.setItem(PANEL_OPEN_KEY, open ? "1" : "0");
  } catch {
    /* ignore */
  }
}

/** Active sources for API calls: saved prefs restricted to what the server can use right now. */
export function resolveEnabledSources(
  saved: PriceSourceId[],
  availableIds: Iterable<PriceSourceId>
): PriceSourceId[] {
  const available = new Set(availableIds);
  const active = saved.filter((id) => available.has(id));
  if (active.length) return active;
  const fallback = DEFAULT_ENABLED_SOURCES.filter((id) => available.has(id));
  return fallback.length ? fallback : (["steam"] as PriceSourceId[]);
}

export function sourceLabel(id: PriceSourceId): string {
  const labels: Record<PriceSourceId, string> = {
    steam: "Steam",
    csfloat: "CSFloat",
    skinport: "Skinport",
    buff: "Buff",
    csmoney: "CS.Money",
    skinmonkey: "SkinMonkey",
  };
  return labels[id] ?? id;
}
