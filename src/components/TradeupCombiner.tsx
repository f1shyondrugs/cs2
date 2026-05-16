import { useCallback, useEffect, useRef, useState } from "react";
import type { TradeUpResult } from "../../shared/types";
import {
  listStoredTradeups,
  loadStoredTradeup,
  RARITIES,
  getRarityStyle,
  rarityIdFromDisplayName,
  type StoredTradeupSummary,
} from "../api";
import { formatPrice } from "../../shared/currency";
import type { SlotState } from "../types/slot";
import { wearAbbrev } from "../utils/float";
import {
  loadCombinerFilters,
  saveCombinerFilters,
  type CombinerFilterPrefs,
} from "../utils/combinerSettings";
import { isOnWatchlist, loadWatchlist, toggleWatchlistId } from "../utils/watchlist";
import { CombinerTableSkeleton } from "./Skeleton";

interface TradeupCombinerProps {
  combinerStatus: {
    running: boolean;
    cycle: number;
    done: number;
    total: number;
    stored: number;
    pricingMode?: string;
    phase?: "uniform" | "mixed";
  };
  onLoad: (slots: SlotState[], result: TradeUpResult) => void;
  onLoadStart?: () => void;
}

function parseNum(s: string): number | undefined {
  if (s.trim() === "") return undefined;
  const n = Number(s);
  return Number.isFinite(n) ? n : undefined;
}

const PAGE_SIZE = 100;

function toListParams(prefs: CombinerFilterPrefs) {
  return {
    sort: prefs.sort,
    minProfit: parseNum(prefs.minProfit),
    maxInputCost: parseNum(prefs.maxSpend),
    minProfitChance: parseNum(prefs.minWinChance)
      ? parseNum(prefs.minWinChance)! / 100
      : undefined,
    minRoi: parseNum(prefs.minRoi),
    rarity: prefs.rarity || undefined,
    limit: PAGE_SIZE,
  };
}

export function TradeupCombiner({ combinerStatus, onLoad, onLoadStart }: TradeupCombinerProps) {
  const [prefs, setPrefs] = useState<CombinerFilterPrefs>(() => loadCombinerFilters());
  const [watchlistIds, setWatchlistIds] = useState<number[]>(() => loadWatchlist());
  const [q, setQ] = useState("");
  const [rows, setRows] = useState<StoredTradeupSummary[]>([]);
  const [total, setTotal] = useState<number | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [initialLoading, setInitialLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadingId, setLoadingId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const loadMoreRef = useRef<HTMLDivElement>(null);
  const rowsLengthRef = useRef(0);
  rowsLengthRef.current = rows.length;

  const updatePrefs = (patch: Partial<CombinerFilterPrefs>) => {
    setPrefs((p) => {
      const next = { ...p, ...patch };
      saveCombinerFilters(next);
      return next;
    });
  };

  const listQuery = useCallback(() => {
    const base = {
      ...toListParams(prefs),
      q: q.trim() || undefined,
    };
    if (prefs.watchlistOnly) {
      return { ...base, ids: watchlistIds };
    }
    return base;
  }, [prefs, q, watchlistIds]);

  const refresh = useCallback(
    async (opts?: { skeleton?: boolean }) => {
      const showSkeleton = opts?.skeleton !== false;
      if (showSkeleton) setRefreshing(true);
      try {
        if (prefs.watchlistOnly && watchlistIds.length === 0) {
          setRows([]);
          setTotal(0);
          setHasMore(false);
          setError(null);
          return;
        }
        const data = await listStoredTradeups({
          ...listQuery(),
          offset: 0,
          includeTotal: true,
        });
        setRows(data.rows);
        if (data.total != null) setTotal(data.total);
        setHasMore(data.hasMore);
        setError(null);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Failed to load list");
      } finally {
        setInitialLoading(false);
        if (showSkeleton) setRefreshing(false);
      }
    },
    [listQuery, prefs.watchlistOnly, watchlistIds.length]
  );

  const loadMore = useCallback(async () => {
    if (loadingMore || refreshing || !hasMore) return;
    setLoadingMore(true);
    try {
      const data = await listStoredTradeups({
        ...listQuery(),
        offset: rowsLengthRef.current,
        includeTotal: false,
      });
      setRows((prev) => {
        const seen = new Set(prev.map((r) => r.id));
        const next = [...prev];
        for (const row of data.rows) {
          if (!seen.has(row.id)) next.push(row);
        }
        return next;
      });
      if (data.total != null) setTotal(data.total);
      setHasMore(data.hasMore);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load more");
    } finally {
      setLoadingMore(false);
    }
  }, [hasMore, listQuery, loadingMore, refreshing]);

  useEffect(() => {
    const t = setTimeout(() => refresh({ skeleton: true }), 80);
    return () => clearTimeout(t);
  }, [refresh]);

  useEffect(() => {
    const id = setInterval(() => {
      if (rowsLengthRef.current <= PAGE_SIZE) {
        void refresh({ skeleton: false });
      }
    }, 15000);
    return () => clearInterval(id);
  }, [refresh]);

  useEffect(() => {
    const root = scrollRef.current;
    const target = loadMoreRef.current;
    if (!root || !target || !hasMore) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) void loadMore();
      },
      { root, rootMargin: "200px", threshold: 0 }
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, [hasMore, loadMore, rows.length]);

  const handleToggleWatchlist = (id: number) => {
    const next = toggleWatchlistId(id);
    setWatchlistIds(next);
    if (prefs.watchlistOnly) {
      void refresh({ skeleton: false });
    }
  };

  const setListScope = (watchlistOnly: boolean) => {
    updatePrefs({ watchlistOnly });
  };

  const handleLoad = (id: number) => {
    setLoadingId(id);
    setError(null);
    onLoadStart?.();

    void loadStoredTradeup(id)
      .then(({ slots, result }) => onLoad(slots, result))
      .catch((e) => setError(e instanceof Error ? e.message : "Load failed"))
      .finally(() => setLoadingId(null));
  };

  const sortLabel =
    prefs.sort === "profit_chance"
      ? "win chance"
      : prefs.sort === "roi"
        ? "ROI"
        : "profit";

  const contractSizeLabel = (r: StoredTradeupSummary) =>
    r.contractType === "gold" ? "5× ★" : "10×";

  const pct =
    combinerStatus.total > 0
      ? Math.round((combinerStatus.done / combinerStatus.total) * 100)
      : 0;

  return (
    <div className="combiner-panel panel">
      <h2>Combiner</h2>
      <p className="combiner-intro">
        The server scans uniform and mixed collection contracts in the background. Prices use
        CSFloat only (thousands of scans would hit Steam rate limits). Use the Calculator tab
        for full Steam + CSFloat comparison on your contract. Star contracts to build a watchlist,
        then switch Show → Watchlist to track only those.
      </p>

      <p className="combiner-progress">
        Background: cycle {combinerStatus.cycle} · {combinerStatus.done} / {combinerStatus.total}{" "}
        skins ({pct}%) · {combinerStatus.stored} total stored
      </p>

      <div className="combiner-filters">
        <div className="combiner-list-scope">
          <span className="combiner-list-scope-label">Show</span>
          <div className="combiner-list-scope-toggle" role="group" aria-label="List scope">
            <button
              type="button"
              className={`combiner-scope-btn${!prefs.watchlistOnly ? " active" : ""}`}
              onClick={() => setListScope(false)}
            >
              All contracts
            </button>
            <button
              type="button"
              className={`combiner-scope-btn${prefs.watchlistOnly ? " active" : ""}`}
              onClick={() => setListScope(true)}
            >
              Watchlist ({watchlistIds.length})
            </button>
          </div>
        </div>
        <div className="combiner-filter-row">
          <label>
            Max spend (€)
            <input
              type="number"
              min={0}
              step="1"
              placeholder="No limit"
              value={prefs.maxSpend}
              onChange={(e) => updatePrefs({ maxSpend: e.target.value })}
            />
          </label>
          <label>
            Min profit (€)
            <input
              type="number"
              step="0.01"
              placeholder="Any"
              value={prefs.minProfit}
              onChange={(e) => updatePrefs({ minProfit: e.target.value })}
            />
          </label>
          <label>
            Min win chance (%)
            <input
              type="number"
              min={0}
              max={100}
              step="1"
              placeholder="Any"
              value={prefs.minWinChance}
              onChange={(e) => updatePrefs({ minWinChance: e.target.value })}
            />
          </label>
          <label>
            Min ROI (%)
            <input
              type="number"
              step="1"
              placeholder="Any"
              value={prefs.minRoi}
              onChange={(e) => updatePrefs({ minRoi: e.target.value })}
            />
          </label>
        </div>
        <div className="combiner-filter-row">
          <label>
            Sort by
            <select
              value={prefs.sort}
              onChange={(e) =>
                updatePrefs({ sort: e.target.value as CombinerFilterPrefs["sort"] })
              }
            >
              <option value="profit_chance">Best win chance</option>
              <option value="profit">Highest profit</option>
              <option value="roi">Highest ROI</option>
            </select>
          </label>
          <label>
            Rarity
            <select value={prefs.rarity} onChange={(e) => updatePrefs({ rarity: e.target.value })}>
              <option value="">All</option>
              {RARITIES.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Search
            <input
              type="text"
              placeholder="Skin or collection…"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </label>
        </div>
      </div>

      {error && <div className="error">{error}</div>}

      <p className="combiner-meta">
        Showing {refreshing && !rows.length ? "…" : rows.length}
        {total != null ? ` of ${total}` : hasMore ? "+" : ""} matching
        {total != null && total < combinerStatus.stored
          ? ` (${combinerStatus.stored} total stored)`
          : ""}{" "}
        {prefs.watchlistOnly ? " · watchlist" : ""}
        · sorted by {sortLabel}
        {hasMore ? " · scroll for more" : ""}
        {refreshing ? <span className="list-refreshing"> · updating…</span> : null}
        {loadingMore ? <span className="list-refreshing"> · loading more…</span> : null}
      </p>

      {initialLoading || refreshing ? (
        <div className="finder-table-wrap">
          <table className="finder-table">
            <thead>
              <tr>
                <th>Contract</th>
                <th>Cost</th>
                <th>EV</th>
                <th>Win %</th>
                <th>Profit</th>
                <th>ROI</th>
                <th className="finder-actions-col">Actions</th>
              </tr>
            </thead>
            <tbody>
              <CombinerTableSkeleton rows={12} />
            </tbody>
          </table>
        </div>
      ) : !rows.length ? (
        <div className="empty-state">
          {prefs.watchlistOnly ? (
            watchlistIds.length === 0 ? (
              <>
                Your watchlist is empty. Star contracts in the list to save them here, then switch
                to Watchlist.
              </>
            ) : (
              <>
                No watchlist items match these filters. Try widening filters or remove some from
                your watchlist.
              </>
            )
          ) : (
            <>
              No matches for these filters yet. The combiner may still be filling the database —
              try widening filters or wait for the current cycle.
            </>
          )}
        </div>
      ) : (
        <div className="finder-table-wrap" ref={scrollRef}>
          <table className="finder-table">
            <thead>
              <tr>
                <th>Contract</th>
                <th>Cost</th>
                <th>EV</th>
                <th>Win %</th>
                <th>Profit</th>
                <th>ROI</th>
                <th className="finder-actions-col">Actions</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const watched = isOnWatchlist(r.id, watchlistIds);
                const inputRarityId = rarityIdFromDisplayName(r.inputRarity, r.contractType);
                const outputRarityId = rarityIdFromDisplayName(r.outputRarity, r.contractType);
                const inputRs = getRarityStyle(inputRarityId);
                const outputRs = getRarityStyle(outputRarityId);
                return (
                  <tr key={r.id}>
                    <td>
                      <div className="finder-contract-cell">
                        <div className="finder-skin-name" style={{ color: inputRs.color }}>
                          {r.stattrak && <span className="st-badge">ST</span>}
                          {r.skinName}
                          <span className="finder-contract-size">{contractSizeLabel(r)}</span>
                        </div>
                        <div className="finder-rarity-row">
                          <span
                            className="rarity-pill rarity-pill-sm"
                            style={{
                              color: inputRs.color,
                              borderColor: inputRs.border,
                              background: inputRs.bg,
                            }}
                          >
                            {r.inputRarity}
                          </span>
                          <span className="finder-rarity-arrow">→</span>
                          <span
                            className="rarity-pill rarity-pill-sm"
                            style={{
                              color: outputRs.color,
                              borderColor: outputRs.border,
                              background: outputRs.bg,
                            }}
                          >
                            {r.outputRarity}
                          </span>
                        </div>
                        <div className="finder-sub">
                          {wearAbbrev(r.inputWear)} · {r.collectionName}
                        </div>
                      </div>
                    </td>
                  <td>{formatPrice(r.inputCost)}</td>
                  <td>{formatPrice(r.expectedValue)}</td>
                  <td className={(r.profitChancePercent ?? 0) >= 50 ? "positive" : ""}>
                    {r.profitChancePercent.toFixed(1)}%
                  </td>
                  <td className={(r.profit ?? 0) >= 0 ? "positive" : "negative"}>
                    {(r.profit ?? 0) >= 0 ? "+" : ""}
                    {formatPrice(r.profit)}
                  </td>
                  <td className={(r.roi ?? 0) >= 0 ? "positive" : "negative"}>
                    {r.roi != null ? `${r.roi >= 0 ? "+" : ""}${r.roi.toFixed(1)}%` : "—"}
                  </td>
                  <td className="finder-actions-cell">
                    <div className="finder-actions-inner">
                      <button
                        type="button"
                        className={`btn-watchlist${watched ? " on" : ""}`}
                        onClick={() => handleToggleWatchlist(r.id)}
                        title={watched ? "Remove from watchlist" : "Add to watchlist"}
                        aria-label={watched ? "Remove from watchlist" : "Add to watchlist"}
                      >
                        {watched ? "★" : "☆"}
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => handleLoad(r.id)}
                        disabled={loadingId !== null}
                      >
                        {loadingId === r.id ? "…" : "Load"}
                      </button>
                    </div>
                  </td>
                  </tr>
                );
              })}
              {loadingMore ? <CombinerTableSkeleton rows={4} /> : null}
            </tbody>
          </table>
          {hasMore ? (
            <div ref={loadMoreRef} className="list-load-more-sentinel" aria-hidden />
          ) : null}
        </div>
      )}
    </div>
  );
}
