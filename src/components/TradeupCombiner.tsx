import { useCallback, useEffect, useRef, useState } from "react";
import type { TradeUpResult } from "../../shared/types";
import {
  listStoredTradeups,
  loadStoredTradeup,
  deleteSavedTradeup,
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
import { CombinerTableSkeleton } from "./Skeleton";

export type CombinerListTab = "scanner" | "saved";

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
  listTab: CombinerListTab;
  onListTabChange: (tab: CombinerListTab) => void;
  onLoad: (slots: SlotState[], result: TradeUpResult) => void;
  onLoadStart?: () => void;
}

function parseNum(s: string): number | undefined {
  if (s.trim() === "") return undefined;
  const n = Number(s);
  return Number.isFinite(n) ? n : undefined;
}

const PAGE_SIZE = 100;
const FILTER_DEBOUNCE_MS = 350;
const POLL_MS = 20_000;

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

export function TradeupCombiner({
  combinerStatus,
  listTab,
  onListTabChange,
  onLoad,
  onLoadStart,
}: TradeupCombinerProps) {
  const [prefs, setPrefs] = useState<CombinerFilterPrefs>(() => loadCombinerFilters());
  const [q, setQ] = useState("");
  const [rows, setRows] = useState<StoredTradeupSummary[]>([]);
  const [total, setTotal] = useState<number | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [initialLoading, setInitialLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadingId, setLoadingId] = useState<number | null>(null);
  const [removingId, setRemovingId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const loadMoreRef = useRef<HTMLDivElement>(null);
  const rowsLengthRef = useRef(0);
  const fetchGenRef = useRef(0);

  const updatePrefs = (patch: Partial<CombinerFilterPrefs>) => {
    setPrefs((p) => {
      const next = { ...p, ...patch };
      saveCombinerFilters(next);
      return next;
    });
  };

  const setListTab = (tab: CombinerListTab) => {
    onListTabChange(tab);
    updatePrefs({ listTab: tab });
    setRows([]);
    setHasMore(false);
    setTotal(null);
    fetchGenRef.current += 1;
  };

  const listQuery = useCallback(() => {
    return {
      ...toListParams(prefs),
      q: q.trim() || undefined,
      source: listTab,
    };
  }, [prefs, q, listTab]);

  const refresh = useCallback(
    async (opts?: { skeleton?: boolean }) => {
      const gen = ++fetchGenRef.current;
      const showSkeleton = opts?.skeleton === true;

      if (showSkeleton) setRefreshing(true);
      try {
        const data = await listStoredTradeups({
          ...listQuery(),
          offset: 0,
          includeTotal: false,
        });

        if (gen !== fetchGenRef.current) return;

        setRows(data.rows);
        setTotal(data.total);
        setHasMore(data.hasMore);
        setError(null);
      } catch (e) {
        if (gen !== fetchGenRef.current) return;
        setError(e instanceof Error ? e.message : "Failed to load list");
      } finally {
        if (gen !== fetchGenRef.current) return;
        setInitialLoading(false);
        if (showSkeleton) setRefreshing(false);
      }
    },
    [listQuery]
  );

  const loadMore = useCallback(async () => {
    if (loadingMore || refreshing || !hasMore) return;
    const gen = fetchGenRef.current;
    setLoadingMore(true);
    try {
      const data = await listStoredTradeups({
        ...listQuery(),
        offset: rowsLengthRef.current,
        includeTotal: false,
      });
      if (gen !== fetchGenRef.current) return;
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

  rowsLengthRef.current = rows.length;

  useEffect(() => {
    const skeleton = rowsLengthRef.current === 0;
    const t = setTimeout(() => void refresh({ skeleton }), FILTER_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [
    prefs.sort,
    prefs.minProfit,
    prefs.minWinChance,
    prefs.maxSpend,
    prefs.minRoi,
    prefs.rarity,
    q,
    listTab,
    refresh,
  ]);

  useEffect(() => {
    if (listTab !== "scanner") return;
    const id = setInterval(() => {
      if (rowsLengthRef.current <= PAGE_SIZE) {
        void refresh({ skeleton: false });
      }
    }, POLL_MS);
    return () => clearInterval(id);
  }, [listTab, refresh]);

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

  const handleLoad = (id: number) => {
    setLoadingId(id);
    setError(null);
    onLoadStart?.();

    void loadStoredTradeup(id, listTab)
      .then(({ slots, result }) => onLoad(slots, result))
      .catch((e) => setError(e instanceof Error ? e.message : "Load failed"))
      .finally(() => setLoadingId(null));
  };

  const handleUnsave = (id: number) => {
    setRemovingId(id);
    setError(null);
    void deleteSavedTradeup(id)
      .then(() => {
        setRows((prev) => prev.filter((r) => r.id !== id));
        setTotal((t) => (t != null && t > 0 ? t - 1 : t));
      })
      .catch((e) => setError(e instanceof Error ? e.message : "Failed to remove"))
      .finally(() => setRemovingId(null));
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

  const emptyMessage =
    listTab === "saved"
      ? "Nothing saved yet. Run a contract in the Calculator and click Save to list."
      : "No matches for these filters yet. The background combiner may still be scanning — try widening filters or wait for the current cycle.";

  return (
    <div className="combiner-panel panel">
      <h2>Combiner</h2>

      <div className="combiner-list-tabs" role="tablist" aria-label="Combiner lists">
        <button
          type="button"
          role="tab"
          aria-selected={listTab === "scanner"}
          className={`combiner-tab-btn${listTab === "scanner" ? " active" : ""}`}
          onClick={() => setListTab("scanner")}
        >
          Discoveries
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={listTab === "saved"}
          className={`combiner-tab-btn${listTab === "saved" ? " active" : ""}`}
          onClick={() => setListTab("saved")}
        >
          Saved
        </button>
      </div>

      <p className="combiner-intro">
        {listTab === "saved"
          ? "Upgrades you saved from the Calculator. Load any row back into the calculator to tweak or re-price."
          : "Profitable contracts found by the background scanner (CSFloat pricing). Save your own builds from the Calculator tab."}
      </p>

      {listTab === "scanner" && (
        <p className="combiner-progress">
          Background scan: cycle {combinerStatus.cycle} · {combinerStatus.done} /{" "}
          {combinerStatus.total} tasks ({pct}%) · {combinerStatus.stored} stored
        </p>
      )}

      <div className="combiner-filters">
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
        {listTab === "scanner" && total != null && total < combinerStatus.stored
          ? ` (${combinerStatus.stored} total stored)`
          : ""}{" "}
        · {listTab === "saved" ? "saved from calculator" : "scanner"} · sorted by {sortLabel}
        {hasMore ? " · scroll for more" : ""}
        {refreshing ? <span className="list-refreshing"> · updating…</span> : null}
        {loadingMore ? <span className="list-refreshing"> · loading more…</span> : null}
      </p>

      {initialLoading || (refreshing && rows.length === 0) ? (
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
        <div className="empty-state">{emptyMessage}</div>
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
                          className="btn btn-secondary btn-sm"
                          onClick={() => handleLoad(r.id)}
                          disabled={loadingId !== null || removingId !== null}
                        >
                          {loadingId === r.id ? "…" : "Load"}
                        </button>
                        {listTab === "saved" && (
                          <button
                            type="button"
                            className="btn btn-sm btn-unsave"
                            onClick={() => handleUnsave(r.id)}
                            disabled={loadingId !== null || removingId !== null}
                            title="Remove from saved list"
                          >
                            {removingId === r.id ? "…" : "Unsave"}
                          </button>
                        )}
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
