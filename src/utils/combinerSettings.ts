const KEY = "cs2-combiner-filters-v2";
const LEGACY_KEY = "cs2-combiner-filters";

export interface CombinerFilterPrefs {
  sort: "profit" | "roi" | "profit_chance";
  minProfit: string;
  minWinChance: string;
  maxSpend: string;
  minRoi: string;
  rarity: string;
  /** When true, list only trade-ups saved to the watchlist. */
  watchlistOnly: boolean;
}

const DEFAULTS: CombinerFilterPrefs = {
  sort: "profit_chance",
  minProfit: "",
  minWinChance: "",
  maxSpend: "",
  minRoi: "",
  rarity: "",
  watchlistOnly: false,
};

export function loadCombinerFilters(): CombinerFilterPrefs {
  try {
    let raw = localStorage.getItem(KEY);
    if (!raw) {
      const legacy = localStorage.getItem(LEGACY_KEY);
      if (legacy) {
        const parsed = JSON.parse(legacy) as Partial<CombinerFilterPrefs>;
        // Old default minProfit "0" hid almost everything — treat as no filter.
        if (parsed.minProfit === "0") parsed.minProfit = "";
        raw = JSON.stringify({ ...DEFAULTS, ...parsed });
        localStorage.setItem(KEY, raw);
      }
    }
    if (!raw) return { ...DEFAULTS };
    return { ...DEFAULTS, ...JSON.parse(raw) };
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveCombinerFilters(prefs: CombinerFilterPrefs): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(prefs));
  } catch {
    /* ignore */
  }
}
