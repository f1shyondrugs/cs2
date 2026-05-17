import { useState, useCallback, useEffect, useMemo } from "react";
import type { Skin, TradeUpInput, TradeUpResult } from "../shared/types";
import { buildMarketHashName } from "../shared/tradeup";
import { getDisplayRarity, getRarityStyle } from "../shared/rarities";
import {
  searchSkins,
  calculateTradeUp,
  saveTradeUp,
  fetchPricesBatch,
  fetchOutcomeHashes,
  fetchPriceConfig,
  fetchCombinerStatus,
  syncCombinerSources,
  outcomeToPriceBatchItem,
  slotToPriceBatchItem,
  type PriceBatchItem,
  RARITIES,
} from "./api";
import { formatPrice } from "../shared/currency";
import type { PriceQuote, PriceSourceId } from "../shared/pricing";
import { priceLookupKey } from "../shared/pricing";
import type { SlotState } from "./types/slot";
import { SlotEditor } from "./components/SlotEditor";
import { PriceSettings, usePriceSourcesState, type PriceSourceMeta } from "./components/PriceSettings";
import { PriceSourceIcon } from "./components/PriceSourceIcon";
import { PriceWithSource } from "./components/PriceWithSource";
import { defaultFloatForWear, formatFloat, wearAbbrev } from "./utils/float";
import {
  canAddSkinToContract,
  createEmptySlots,
  getContractRarityId,
  getContractRarityName,
  getContractSize,
  getMismatchedSlotIndices,
  hasUniformRarity,
  isGoldContract,
  resizeSlots,
} from "./utils/contract";
import { sourceLabel } from "./utils/priceSettings";
import { getPrimaryMarketUrl } from "./utils/marketLinks";
import { TradeupCombiner, type CombinerListTab } from "./components/TradeupCombiner";
import { loadCombinerFilters, saveCombinerFilters } from "./utils/combinerSettings";
import { CalculatorResultsSkeleton, CalculatorSlotsSkeleton } from "./components/Skeleton";

const DEFAULT_SLOTS = createEmptySlots(10);

type AppView = "calculator" | "combiner";

export default function App() {
  const [slots, setSlots] = useState<SlotState[]>(DEFAULT_SLOTS);
  const [selectedSlot, setSelectedSlot] = useState(0);
  const [query, setQuery] = useState("");
  const [rarityFilter, setRarityFilter] = useState("");
  const [searchResults, setSearchResults] = useState<Skin[]>([]);
  const [result, setResult] = useState<TradeUpResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sourcesMeta, setSourcesMeta] = useState<PriceSourceMeta[]>([]);
  const [enabledSources, savedSources, setSavedSources] = usePriceSourcesState(sourcesMeta);
  const [quotesByKey, setQuotesByKey] = useState<Record<string, PriceQuote>>({});
  const [pricesLoading, setPricesLoading] = useState(false);
  const [outcomePrefetchItems, setOutcomePrefetchItems] = useState<PriceBatchItem[]>([]);
  const [loadingHint, setLoadingHint] = useState("");
  const [view, setView] = useState<AppView>("calculator");
  const [combinerListTab, setCombinerListTab] = useState<CombinerListTab>(
    () => loadCombinerFilters().listTab
  );
  const [contractLoading, setContractLoading] = useState(false);
  const [combinerStatus, setCombinerStatus] = useState({
    running: false,
    cycle: 0,
    done: 0,
    total: 0,
    stored: 0,
    pricingMode: "csfloat",
    phase: "uniform" as const,
  });

  useEffect(() => {
    fetchPriceConfig()
      .then((cfg) => setSourcesMeta(cfg.sources))
      .catch(() => setSourcesMeta([]));
  }, []);

  const enabledSourcesKey = enabledSources.join(",");

  useEffect(() => {
    const poll = async () => {
      setCombinerStatus(await fetchCombinerStatus());
    };
    poll();
    const id = setInterval(poll, 3000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    if (enabledSources.length) syncCombinerSources(enabledSources).catch(() => {});
  }, [enabledSourcesKey]);

  useEffect(() => {
    const t = setTimeout(async () => {
      if (query.length < 2 && !rarityFilter) {
        setSearchResults([]);
        return;
      }
      try {
        setSearchResults(await searchSkins(query, rarityFilter || undefined));
      } catch {
        setSearchResults([]);
      }
    }, 250);
    return () => clearTimeout(t);
  }, [query, rarityFilter]);

  const slotHashMap = useMemo(() => {
    const byIndex: { index: number; hash: string; priceKey: string }[] = [];
    slots.forEach((s, i) => {
      if (!s.skin) return;
      const hash = buildMarketHashName(s.skin.name, s.wear, s.stattrak ?? false);
      byIndex.push({ index: i, hash, priceKey: priceLookupKey(hash, s.float) });
    });
    return byIndex;
  }, [slots]);

  const slotPriceItems = useMemo(() => {
    const items: PriceBatchItem[] = [];
    slots.forEach((s) => {
      if (!s.skin) return;
      items.push(slotToPriceBatchItem(s.skin, s.wear, s.float, s.stattrak ?? false));
    });
    return items;
  }, [slots]);

  const slotPrices = useMemo(() => {
    const next: Record<number, number | null> = {};
    slotHashMap.forEach(({ index, priceKey }) => {
      next[index] =
        quotesByKey[priceKey]?.buyPrice ?? quotesByKey[priceKey]?.lowestPrice ?? null;
    });
    return next;
  }, [slotHashMap, quotesByKey]);

  const filledCount = slots.filter((s) => s.skinId).length;
  const contractRarityId = getContractRarityId(slots);
  const contractRarityName = getContractRarityName(slots);
  const contractSize = getContractSize(contractRarityId);
  const goldContract = isGoldContract(contractRarityId);

  useEffect(() => {
    setSlots((prev) => resizeSlots(prev, contractSize));
  }, [contractSize]);
  const mismatchedSlots = useMemo(() => getMismatchedSlotIndices(slots), [slots]);
  const rarityMismatch = mismatchedSlots.length > 0;
  const contractFingerprint = useMemo(
    () =>
      slots
        .map((s) => `${s.skinId}|${s.wear}|${s.float}|${s.stattrak}`)
        .join(";"),
    [slots]
  );

  const contractReady = filledCount === contractSize && !rarityMismatch;

  useEffect(() => {
    if (!contractReady) {
      setOutcomePrefetchItems([]);
      return;
    }
    let cancelled = false;
    const t = setTimeout(async () => {
      try {
        const inputs: TradeUpInput[] = slots.map((s) => ({
          skinId: s.skinId,
          wear: s.wear,
          float: s.float,
          stattrak: s.stattrak,
        }));
        const { items } = await fetchOutcomeHashes(inputs);
        if (!cancelled) setOutcomePrefetchItems(items);
      } catch {
        if (!cancelled) setOutcomePrefetchItems([]);
      }
    }, 150);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [contractReady, contractFingerprint, slots]);

  const allPriceItemsKey = useMemo(() => {
    const byKey = new Map<string, PriceBatchItem>();
    for (const item of slotPriceItems) byKey.set(item.key, item);
    for (const item of outcomePrefetchItems) byKey.set(item.key, item);
    return [...byKey.values()]
      .map((i) => i.key)
      .sort()
      .join("\0");
  }, [slotPriceItems, outcomePrefetchItems]);

  const allPriceItems = useMemo(() => {
    const byKey = new Map<string, PriceBatchItem>();
    for (const item of slotPriceItems) byKey.set(item.key, item);
    for (const item of outcomePrefetchItems) byKey.set(item.key, item);
    return [...byKey.values()];
  }, [slotPriceItems, outcomePrefetchItems]);

  useEffect(() => {
    if (!allPriceItems.length) {
      setQuotesByKey({});
      return;
    }
    const t = setTimeout(async () => {
      setPricesLoading(true);
      try {
        const { quotes } = await fetchPricesBatch(allPriceItems, enabledSources);
        if (Object.keys(quotes).length) {
          setQuotesByKey((prev) => ({ ...prev, ...quotes }));
        }
      } catch {
        /* batch failed — calculate may still fetch on submit */
      } finally {
        setPricesLoading(false);
      }
    }, 150);
    return () => clearTimeout(t);
  }, [allPriceItemsKey, enabledSourcesKey]);

  useEffect(() => {
    if (!result?.outcomes.length) return;
    const missing = result.outcomes
      .map((o) => outcomeToPriceBatchItem(o))
      .filter((item) => {
        const q = quotesByKey[item.key];
        return q?.sellPrice == null && q?.buyPrice == null;
      });
    if (!missing.length) return;

    let cancelled = false;
    void fetchPricesBatch(missing.slice(0, 60), enabledSources)
      .then(({ quotes }) => {
        if (!cancelled && Object.keys(quotes).length) {
          setQuotesByKey((prev) => ({ ...prev, ...quotes }));
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [result, enabledSourcesKey]);

  const visibleSearchResults = useMemo(
    () =>
      contractRarityId
        ? searchResults.filter((s) => s.rarity.id === contractRarityId)
        : searchResults,
    [searchResults, contractRarityId]
  );
  const inputTotal = useMemo(
    () =>
      slotHashMap.reduce((sum, { priceKey }) => sum + (quotesByKey[priceKey]?.buyPrice ?? 0), 0),
    [slotHashMap, quotesByKey]
  );

  const current = slots[selectedSlot];

  const updateSlot = useCallback((index: number, patch: Partial<SlotState>) => {
    setSlots((prev) => {
      const next = [...prev];
      next[index] = { ...next[index], ...patch };
      return next;
    });
    setResult(null);
  }, []);

  const addSkinToSlot = useCallback(
    (skin: Skin, slotIdx?: number) => {
      const idx = slotIdx ?? selectedSlot;
      const blockMsg = canAddSkinToContract(slots, skin);
      if (blockMsg) {
        setError(blockMsg);
        return;
      }
      const wear = skin.wears[2]?.name ?? "Field-Tested";
      setSlots((prev) => {
        const next = [...prev];
        next[idx] = {
          skinId: skin.id,
          wear,
          float: defaultFloatForWear(wear),
          stattrak: false,
          skin,
        };
        return next;
      });
      setSelectedSlot(idx);
      setError(null);
      setResult(null);
    },
    [selectedSlot, slots]
  );

  const fillAllSame = useCallback(() => {
    const first = slots.find((s) => s.skin);
    if (!first?.skin) return;
    setSlots(
      createEmptySlots(contractSize).map(() => ({
        skinId: first.skinId,
        wear: first.wear,
        float: first.float,
        stattrak: first.stattrak,
        skin: first.skin,
      }))
    );
    setResult(null);
  }, [slots, contractSize]);

  const clearSlot = (idx: number) => {
    updateSlot(idx, { skinId: "", wear: "Field-Tested", float: 0.15, stattrak: false, skin: undefined });
  };

  const handleLoadStart = useCallback(() => {
    setContractLoading(true);
    setResult(null);
    setError(null);
    setView("calculator");
  }, []);

  const handleLoadFromFinder = useCallback(
    (loadedSlots: SlotState[], loadedResult: TradeUpResult) => {
      const sized =
        loadedSlots.length === loadedResult.contractSize
          ? loadedSlots
          : resizeSlots(loadedSlots, loadedResult.contractSize);
      setSlots(sized);
      setResult(loadedResult);
      setContractLoading(false);
      setError(null);
      setSelectedSlot(0);
    },
    []
  );

  const handleCalculate = async () => {
    setError(null);
    if (filledCount < contractSize) {
      setError(
        goldContract
          ? `Add ${contractSize} Covert skins for a knife/glove trade-up`
          : `Add ${contractSize} skins to calculate the trade-up`
      );
      return;
    }
    if (!hasUniformRarity(slots)) {
      setError(
        `All ${contractSize} skins must be the same rarity (${contractRarityName ?? "one tier"}). Remove or replace highlighted slots.`
      );
      return;
    }
    setSaveMessage(null);
    setLoading(true);
    try {
      const inputs: TradeUpInput[] = slots.map((s) => ({
        skinId: s.skinId,
        wear: s.wear,
        float: s.float,
        stattrak: s.stattrak,
      }));
      const { items: outcomeItems } = await fetchOutcomeHashes(inputs);
      const missingOutcomes = outcomeItems.filter(
        (item) =>
          quotesByKey[item.key]?.buyPrice == null && quotesByKey[item.key]?.sellPrice == null
      ).length;
      const sourceNames = enabledSources.map(sourceLabel).join(", ");
      setLoadingHint(
        missingOutcomes > 0
          ? `Fetching ${missingOutcomes} outcome price(s) from ${sourceNames}…`
          : "Calculating…"
      );
      const res = await calculateTradeUp(inputs, quotesByKey, enabledSources);
      if (res.quotes && Object.keys(res.quotes).length) {
        setQuotesByKey((prev) => ({ ...prev, ...res.quotes! }));
      }
      setResult(res);
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Failed to calculate";
      setError(
        msg.includes("abort") || msg.includes("timeout")
          ? "Calculation timed out — Steam may be rate-limited. Wait a few minutes, enable CSFloat, or disable Steam in price settings."
          : msg
      );
    } finally {
      setLoading(false);
      setLoadingHint("");
    }
  };

  const handleSave = async () => {
    if (!result || filledCount < contractSize) return;
    setSaving(true);
    setSaveMessage(null);
    setError(null);
    try {
      const inputs: TradeUpInput[] = slots.map((s) => ({
        skinId: s.skinId,
        wear: s.wear,
        float: s.float,
        stattrak: s.stattrak,
      }));
      const { id } = await saveTradeUp(result, inputs);
      setCombinerListTab("saved");
      saveCombinerFilters({ ...loadCombinerFilters(), listTab: "saved" });
      setView("combiner");
      setSaveMessage(`Saved (id ${id}). See Combiner → Saved.`);
      const status = await fetchCombinerStatus();
      setCombinerStatus(status);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to save");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="app">
      <header>
        <h1>
          CS2 <span>Trade-Up</span> Calculator
        </h1>
        <p>
          Pick 10 skins for a standard trade-up, or 5 Covert (red) skins for a knife/glove contract.
        </p>
        <nav className="app-nav" aria-label="Main">
          <button
            type="button"
            className={`app-nav-btn ${view === "calculator" ? "active" : ""}`}
            onClick={() => setView("calculator")}
          >
            Calculator
          </button>
          <button
            type="button"
            className={`app-nav-btn ${view === "combiner" ? "active" : ""}`}
            onClick={() => setView("combiner")}
          >
            Combiner
          </button>
        </nav>
        {combinerStatus.running && (
          <p className="combiner-status-bar">
            Combiner running · cycle {combinerStatus.cycle} · {combinerStatus.done}/
            {combinerStatus.total} tasks · {combinerStatus.stored} stored
            {combinerStatus.phase === "mixed" ? " · mixed collections" : ""}
            {combinerStatus.pricingMode === "csfloat"
              ? " · combiner: CSFloat (calculator still uses Steam + CSFloat)"
              : combinerStatus.pricingMode
                ? ` · combiner: ${combinerStatus.pricingMode}`
                : ""}
          </p>
        )}
        {sourcesMeta.length > 0 && (
          <PriceSettings
            sourcesMeta={sourcesMeta}
            enabled={enabledSources}
            saved={savedSources}
            onSavedChange={setSavedSources}
          />
        )}
      </header>

      {view === "combiner" ? (
        <TradeupCombiner
          combinerStatus={combinerStatus}
          listTab={combinerListTab}
          onListTabChange={setCombinerListTab}
          onLoad={handleLoadFromFinder}
          onLoadStart={handleLoadStart}
        />
      ) : (
      <div className="layout layout-wide">
        <section className="panel panel-inputs">
          <h2>Your contract</h2>

          <div className="search-box">
            <input
              type="text"
              placeholder="Search a skin to add…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>

          <div className="rarity-tabs">
            <button
              type="button"
              className={`rarity-tab ${!rarityFilter ? "active" : ""}`}
              onClick={() => setRarityFilter("")}
            >
              All
            </button>
            {RARITIES.map((r) => (
              <button
                key={r.id}
                type="button"
                className={`rarity-tab ${rarityFilter === r.id ? "active" : ""}`}
                style={
                  {
                    "--tab-color": r.color,
                    color: rarityFilter === r.id ? r.color : undefined,
                    borderColor: rarityFilter === r.id ? r.border : undefined,
                    background: rarityFilter === r.id ? r.bg : undefined,
                  } as React.CSSProperties
                }
                onClick={() => setRarityFilter(r.id)}
              >
                {r.name}
              </button>
            ))}
          </div>

          {visibleSearchResults.length > 0 && (
            <div className="search-results">
              {visibleSearchResults.map((skin) => {
                const rs = getRarityStyle(skin.rarity.id);
                return (
                  <button
                    key={skin.id}
                    type="button"
                    className="skin-option"
                    style={{ borderLeftColor: rs.color }}
                    onClick={() => addSkinToSlot(skin)}
                  >
                    <img src={skin.image} alt="" />
                    <div className="info">
                      <div className="name" style={{ color: rs.color }}>
                        {skin.name}
                      </div>
                      <div className="meta">
                        {skin.rarity.name} · {skin.collections[0]?.name ?? "—"}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          <p className="grid-hint">
            Click a slot to configure · {filledCount}/{contractSize} filled
            {contractRarityName && (
              <span className="contract-rarity-hint">
                {" "}
                · {contractRarityName} only
                {goldContract && " · 5 → knife/glove"}
              </span>
            )}
          </p>

          {rarityMismatch && (
            <div className="rarity-warning">
              Mixed rarities — all {contractSize} inputs must be the same tier. Highlighted slots
              don&apos;t match{" "}
              <strong>{contractRarityName}</strong>.
            </div>
          )}

          {contractLoading ? (
            <CalculatorSlotsSkeleton count={contractSize} />
          ) : (
          <div className="inputs-grid inputs-grid-spaced">
            {slots.map((slot, i) => {
              const rs = slot.skin ? getRarityStyle(slot.skin.rarity.id) : null;
              const mismatch = mismatchedSlots.includes(i);
              return (
                <div
                  key={i}
                  role="button"
                  tabIndex={0}
                  className={`input-slot ${slot.skin ? "filled" : ""} ${selectedSlot === i ? "selected" : ""} ${mismatch ? "rarity-mismatch" : ""}`}
                  style={
                    rs
                      ? ({
                          borderColor: mismatch ? undefined : rs.border,
                          background: rs.bg,
                          boxShadow: selectedSlot === i ? `0 0 0 2px ${rs.color}` : undefined,
                        } as React.CSSProperties)
                      : undefined
                  }
                  onClick={() => setSelectedSlot(i)}
                  onKeyDown={(e) => e.key === "Enter" && setSelectedSlot(i)}
                >
                  <span className="slot-num">{i + 1}</span>
                  {slot.skin ? (
                    <>
                      {slot.stattrak && <span className="slot-st">ST</span>}
                      <img className="slot-img" src={slot.skin.image} alt="" />
                      <div className="slot-details">
                        <span className="slot-wear">{wearAbbrev(slot.wear)}</span>
                        <span className="slot-float">{formatFloat(slot.float)}</span>
                      </div>
                      {slotPrices[i] != null && (
                        <span className="slot-price">
                          {(() => {
                            const slotRef = slotHashMap.find((p) => p.index === i);
                            const hash = slotRef?.hash ?? "";
                            const q = slotRef ? quotesByKey[slotRef.priceKey] : undefined;
                            return (
                              <PriceWithSource
                                price={slotPrices[i]}
                                source={q?.buySource ?? null}
                                marketHashName={hash}
                                bySource={q?.bySource}
                                enabledSources={enabledSources}
                                pickMode="lowest"
                                iconSize={14}
                                floatPrice={q?.floatPrice}
                              />
                            );
                          })()}
                        </span>
                      )}
                      <button
                        type="button"
                        className="slot-remove"
                        onClick={(e) => {
                          e.stopPropagation();
                          clearSlot(i);
                        }}
                        aria-label="Remove"
                      >
                        ×
                      </button>
                    </>
                  ) : (
                    <span className="slot-plus">+</span>
                  )}
                </div>
              );
            })}
          </div>
          )}

          {!contractLoading && filledCount > 0 && (
            <div className="input-total-bar">
              <span>Total cost</span>
              <strong>{formatPrice(inputTotal || null)}</strong>
              {pricesLoading && <span className="price-loading-inline">updating prices…</span>}
            </div>
          )}

          {!contractLoading && (
          <SlotEditor
            slotIndex={selectedSlot}
            slot={current}
            price={slotPrices[selectedSlot]}
            marketHashName={
              current.skin
                ? buildMarketHashName(
                    current.skin.name,
                    current.wear,
                    current.stattrak ?? false
                  )
                : ""
            }
            priceQuote={
              current.skin
                ? quotesByKey[
                    priceLookupKey(
                      buildMarketHashName(
                        current.skin.name,
                        current.wear,
                        current.stattrak ?? false
                      ),
                      current.float
                    )
                  ]
                : undefined
            }
            enabledSources={enabledSources}
            priceLoading={pricesLoading && !!current.skin}
            onUpdate={(patch) => updateSlot(selectedSlot, patch)}
            onRemove={() => clearSlot(selectedSlot)}
          />
          )}

          {!contractLoading && (
          <div className="actions actions-spaced">
            <button type="button" className="btn btn-secondary" onClick={fillAllSame} disabled={filledCount < 1}>
              Copy slot 1 → all
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={handleCalculate}
              disabled={loading || filledCount < contractSize || rarityMismatch}
            >
              {loading ? "Calculating…" : "Calculate"}
            </button>
          </div>
          )}
        </section>

        <section className="panel">
          <h2>Results</h2>

          {error && <div className="error">{error}</div>}
          {contractLoading && <CalculatorResultsSkeleton />}
          {loading && !contractLoading && (
            <div className="loading">{loadingHint || "Working…"}</div>
          )}

          {!loading && !contractLoading && !result && !error && (
            <div className="empty-state">
              Fill all {contractSize} slots, then hit Calculate.
            </div>
          )}

          {result && !loading && !contractLoading && (
            <>
              <div className="results-actions">
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => void handleSave()}
                  disabled={saving}
                >
                  {saving ? "Saving…" : "Save to list"}
                </button>
                {saveMessage && <p className="save-hint">{saveMessage}</p>}
              </div>

              <div className="stats-row stats-row-5">
                <div className="stat-card">
                  <div className="label">Cost</div>
                  <div className="value">{formatPrice(result.inputCost)}</div>
                </div>
                <div className="stat-card">
                  <div className="label">Expected</div>
                  <div className="value">{formatPrice(result.expectedValue)}</div>
                </div>
                <div className="stat-card">
                  <div className="label">Profit</div>
                  <div className={`value ${result.profit >= 0 ? "positive" : "negative"}`}>
                    {result.profit >= 0 ? "+" : ""}
                    {formatPrice(result.profit)}
                  </div>
                </div>
                <div className="stat-card">
                  <div className="label">Chance to profit</div>
                  <div className={`value ${result.profitChance > 0 ? "positive" : "negative"}`}>
                    {result.profitChancePercent.toFixed(1)}%
                  </div>
                </div>
                <div className="stat-card">
                  <div className="label">ROI</div>
                  <div className={`value ${result.roi >= 0 ? "positive" : "negative"}`}>
                    {result.roi >= 0 ? "+" : ""}
                    {result.roi.toFixed(1)}%
                  </div>
                </div>
              </div>

              <div className="result-meta">
                <span
                  className="rarity-pill"
                  style={{
                    color: getRarityStyle(result.inputs[0]?.rarity.id ?? "").color,
                    borderColor: getRarityStyle(result.inputs[0]?.rarity.id ?? "").border,
                    background: getRarityStyle(result.inputs[0]?.rarity.id ?? "").bg,
                  }}
                >
                  {result.inputRarity}
                </span>
                <span>→</span>
                <span
                  className="rarity-pill"
                  style={(() => {
                    const o = result.outcomes[0];
                    const dr = o
                      ? getDisplayRarity(o.rarity, o.name)
                      : { id: "rarity_ancient", name: result.outputRarity, color: "" };
                    const rs = getRarityStyle(dr.id);
                    return {
                      color: rs.color,
                      borderColor: rs.border,
                      background: rs.bg,
                    };
                  })()}
                >
                  {result.contractType === "gold" ? "Extraordinary" : result.outputRarity}
                </span>
                {result.stattrak && <span className="st-badge">StatTrak™</span>}
                {result.inputs.length > 0 && (
                  <span className="result-avg-float">
                    Avg float{" "}
                    {formatFloat(
                      result.inputs.reduce((sum, inp) => sum + inp.float, 0) / result.inputs.length
                    )}
                  </span>
                )}
              </div>

              <div className="collection-bars">
                <h2>Collections</h2>
                {result.collectionBreakdown.map((c) => (
                  <div key={c.collectionId} className="collection-bar">
                    <div className="bar-header">
                      <span>{c.collectionName}</span>
                      <span>
                        {c.count}/{result.contractSize} · {(c.chance * 100).toFixed(0)}%
                      </span>
                    </div>
                    <div className="bar-track">
                      <div className="bar-fill" style={{ width: `${c.chance * 100}%` }} />
                    </div>
                  </div>
                ))}
              </div>

              <h2>Outcomes</h2>
              <div className="outcomes-list">
                {result.outcomes.map((o) => {
                  const dr = getDisplayRarity(o.rarity, o.name);
                  const rs = getRarityStyle(dr.id);
                  const outcomeQuote =
                    quotesByKey[priceLookupKey(o.marketHashName, o.predictedFloat)];
                  return (
                    <div
                      key={`${o.skinId}-${o.collectionId}`}
                      className={`outcome-row ${o.profitable ? "outcome-profitable" : ""}`}
                      style={{
                        borderLeftColor: rs.color,
                        background: rs.bg,
                      }}
                    >
                      <img src={o.image} alt="" />
                      <div className="details">
                        <div className="name" style={{ color: rs.color }}>
                          {(() => {
                            const marketUrl = getPrimaryMarketUrl(
                              o.marketHashName,
                              (outcomeQuote?.sellSource ??
                                o.priceSource) as PriceSourceId | null,
                              enabledSources
                            );
                            return marketUrl ? (
                              <a
                                href={marketUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="market-item-link"
                              >
                                {o.name}
                                <span className="market-item-link-icon" aria-hidden>
                                  ↗
                                </span>
                              </a>
                            ) : (
                              o.name
                            );
                          })()}
                        </div>
                        <div className="sub">
                          {o.predictedWear} · float {formatFloat(o.predictedFloat)}
                        </div>
                      </div>
                      <span className="prob-badge">{(o.probability * 100).toFixed(1)}%</span>
                      <span className={`price-badge ${o.profitable ? "profitable" : ""}`}>
                        <PriceWithSource
                          price={o.price ?? outcomeQuote?.sellPrice}
                          marketHashName={o.marketHashName}
                          source={
                            (o.priceSource ?? outcomeQuote?.sellSource) as PriceSourceId | null
                          }
                          bySource={outcomeQuote?.bySource}
                          enabledSources={enabledSources}
                          pickMode="highest"
                          iconSize={16}
                          floatPrice={outcomeQuote?.floatPrice}
                        />
                        {o.profitable && <span className="profit-tag">+</span>}
                      </span>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </section>
      </div>
      )}
    </div>
  );
}
