const STORAGE_KEY = "cs2-tradeup-watchlist-v1";

export function loadWatchlist(): number[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return [...new Set(parsed.filter((id): id is number => typeof id === "number" && id > 0))];
  } catch {
    return [];
  }
}

export function saveWatchlist(ids: number[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(ids));
  } catch {
    /* private mode / quota */
  }
}

export function isOnWatchlist(id: number, ids?: number[]): boolean {
  const list = ids ?? loadWatchlist();
  return list.includes(id);
}

export function toggleWatchlistId(id: number): number[] {
  const current = loadWatchlist();
  const next = current.includes(id) ? current.filter((x) => x !== id) : [...current, id];
  saveWatchlist(next);
  return next;
}
