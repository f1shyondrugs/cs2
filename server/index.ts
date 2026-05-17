import express from "express";
import cors from "cors";
import path from "path";
import { fileURLToPath } from "url";
import {
  loadData,
  getSearchableSkins,
  getSkinsById,
  getCollectionsById,
  getGoldPoolsByCollectionId,
  refreshData,
} from "./services/data.js";
import {
  getQuotesForHashes,
  getQuotesForLookups,
  normalizeSources,
  getCachedPrice,
  seedKnownPrices,
  countUncachedHashes,
  getPriceConfig,
} from "./services/pricing/index.js";
import {
  buildOutcomeLookupItems,
  buildTradeUpLookupItems,
} from "./services/pricing/lookups.js";
import { priceLookupKey } from "../shared/pricing.js";
import { calculateTradeUp, buildMarketHashName } from "../shared/tradeup.js";
import { hasCompleteTradeUpPricing } from "../shared/tradeup-pricing.js";
import type { TradeUpInput } from "../shared/types.js";
import {
  initDatabases,
  listTradeups,
  getTradeup,
  deleteTradeup,
  countScannerTradeups,
  countSavedTradeups,
  type TradeupStore,
} from "./db.js";
import {
  startCombinerBackground,
  setCombinerPriceSources,
  getCombineProgress,
  tradeupRowToLoadPayload,
} from "./services/combiner.js";
import { saveCalculatorTradeUp } from "./services/save-tradeup.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = process.env.PORT ?? 3001;

app.use(cors());
app.use(express.json());

app.use((err: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (res.headersSent) {
    next(err);
    return;
  }
  const message = err instanceof Error ? err.message : "Server error";
  console.error(err);
  res.status(500).json({ error: message });
});

function parseTradeupStore(raw: unknown): TradeupStore | undefined {
  const s = String(raw ?? "");
  return s === "saved" || s === "scanner" ? s : undefined;
}

app.get("/api/health", (_req, res) => {
  res.json({ ok: true });
});

app.get("/api/prices/config", (_req, res) => {
  res.json(getPriceConfig());
});

app.get("/api/skins/search", (req, res) => {
  const q = String(req.query.q ?? "").toLowerCase().trim();
  const rarity = String(req.query.rarity ?? "");
  const limit = Math.min(Number(req.query.limit) || 30, 50);

  let results = getSearchableSkins();

  if (rarity) {
    results = results.filter((s) => s.rarity.id === rarity);
  }

  if (q) {
    results = results.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        s.collections.some((c) => c.name.toLowerCase().includes(q))
    );
  }

  res.json(
    results.slice(0, limit).map((s) => ({
      id: s.id,
      name: s.name,
      rarity: s.rarity,
      collections: s.collections,
      min_float: s.min_float,
      max_float: s.max_float,
      wears: s.wears,
      stattrak: s.stattrak,
      image: s.image,
    }))
  );
});

app.get("/api/skins/:id", (req, res) => {
  const skin = getSkinsById().get(req.params.id);
  if (!skin) return res.status(404).json({ error: "Skin not found" });
  res.json(skin);
});

app.get("/api/rarities", (_req, res) => {
  res.json([
    { id: "rarity_common_weapon", name: "Consumer Grade" },
    { id: "rarity_uncommon_weapon", name: "Industrial Grade" },
    { id: "rarity_rare_weapon", name: "Mil-Spec Grade" },
    { id: "rarity_mythical_weapon", name: "Restricted" },
    { id: "rarity_legendary_weapon", name: "Classified" },
    { id: "rarity_ancient_weapon", name: "Covert (5 → knife/glove)" },
  ]);
});

app.post("/api/prices/batch", async (req, res) => {
  const { hashes, items, sources } = req.body as {
    hashes?: string[];
    items?: {
      key?: string;
      marketHashName: string;
      float?: number;
      minFloat?: number;
      maxFloat?: number;
      skinMin?: number;
      skinMax?: number;
      wearMin?: number;
      wearMax?: number;
      priceSide?: "buy" | "sell";
    }[];
    sources?: string[];
  };

  const lookupItems =
    items?.length ?
      items.slice(0, 60).map((row) => ({
        key: row.key ?? priceLookupKey(row.marketHashName, row.float),
        marketHashName: row.marketHashName,
        float: row.float,
        minFloat: row.minFloat,
        maxFloat: row.maxFloat,
        skinMin: row.skinMin,
        skinMax: row.skinMax,
        wearMin: row.wearMin,
        wearMax: row.wearMax,
        priceSide: row.priceSide,
      }))
    : hashes?.length ?
      [...new Set(hashes)].slice(0, 60).map((marketHashName) => ({
        key: marketHashName,
        marketHashName,
      }))
    : [];

  if (!lookupItems.length) return res.status(400).json({ error: "hashes or items required" });

  const quotes = await getQuotesForLookups(lookupItems, sources);
  const out: Record<string, unknown> = {};
  const prices: Record<string, number | null> = {};
  for (const item of lookupItems) {
    const q = quotes.get(item.key);
    out[item.key] = q ?? {
      marketHashName: item.marketHashName,
      bySource: {},
      lowestPrice: null,
      lowestSource: null,
      highestPrice: null,
      highestSource: null,
      buyPrice: null,
      buySource: null,
      sellPrice: null,
      sellSource: null,
      price: null,
      source: null,
    };
    prices[item.key] = q?.buyPrice ?? null;
  }
  res.json({ quotes: out, prices, fetched: lookupItems.length });
});

app.get("/api/price", async (req, res) => {
  const hash = String(req.query.hash ?? "");
  if (!hash) return res.status(400).json({ error: "hash required" });

  const cached = getCachedPrice(hash);
  if (cached !== null) return res.json({ hash, price: cached, cached: true });

  const quotes = await getQuotesForHashes([hash]);
  const q = quotes.get(hash);
  res.json({ hash, price: q?.price ?? null, source: q?.source ?? null, cached: false });
});

function draftTradeUp(
  inputs: TradeUpInput[],
  skinsById: ReturnType<typeof getSkinsById>,
  collectionsById: ReturnType<typeof getCollectionsById>,
  goldPoolsByCollectionId: ReturnType<typeof getGoldPoolsByCollectionId>
) {
  return calculateTradeUp(
    inputs,
    skinsById,
    collectionsById,
    new Map(),
    goldPoolsByCollectionId
  );
}

app.post("/api/tradeup/outcome-hashes", (req, res) => {
  try {
    const { inputs } = req.body as { inputs: TradeUpInput[] };
    if (!inputs?.length) return res.status(400).json({ error: "inputs required" });
    const skinsById = getSkinsById();
    const draft = draftTradeUp(
      inputs,
      skinsById,
      getCollectionsById(),
      getGoldPoolsByCollectionId()
    );
    const items = buildOutcomeLookupItems(draft);
    const hashes = items.map((i) => i.marketHashName);
    const uncached = countUncachedHashes(hashes);
    res.json({ hashes, items, uncached });
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : "Failed" });
  }
});

app.post("/api/tradeup/calculate", async (req, res) => {
  try {
    const { inputs, knownQuotes } = req.body as {
      inputs: TradeUpInput[];
      knownQuotes?: Record<string, { bySource?: Partial<Record<string, number | null>> }>;
    };
    if (!inputs?.length) {
      return res.status(400).json({ error: "inputs required" });
    }

    const skinsById = getSkinsById();
    const collectionsById = getCollectionsById();

    if (knownQuotes) {
      const steamOnly: Record<string, number> = {};
      for (const [hash, q] of Object.entries(knownQuotes)) {
        const steam = q.bySource?.steam;
        if (steam != null) steamOnly[hash] = steam;
      }
      if (Object.keys(steamOnly).length) seedKnownPrices(steamOnly);
    }

    const goldPoolsByCollectionId = getGoldPoolsByCollectionId();
    const draft = draftTradeUp(
      inputs,
      skinsById,
      collectionsById,
      goldPoolsByCollectionId
    );
    const lookupItems = buildTradeUpLookupItems(inputs, skinsById, draft);
    const steamFetchesNeeded = countUncachedHashes(
      lookupItems.map((i) => i.marketHashName)
    );

    const { sources: priceSources } = req.body as { sources?: string[] };
    const normalized = normalizeSources(priceSources);
    const quotes = await getQuotesForLookups(lookupItems, normalized, {
      csfloatFloatListings: true,
    });
    const prices = new Map<string, number>();
    for (const item of lookupItems) {
      const q = quotes.get(item.key);
      if (!q) continue;
      const price = item.priceSide === "sell" ? q.sellPrice : q.buyPrice;
      if (price != null) prices.set(item.key, price);
    }
    const result = calculateTradeUp(
      inputs,
      skinsById,
      collectionsById,
      prices,
      goldPoolsByCollectionId
    );
    for (const inp of result.inputs) {
      const q = quotes.get(priceLookupKey(inp.marketHashName, inp.float));
      inp.price = q?.buyPrice ?? inp.price;
      inp.priceSource = q?.buySource ?? null;
    }
    for (const out of result.outcomes) {
      const q = quotes.get(priceLookupKey(out.marketHashName, out.predictedFloat));
      out.price = q?.sellPrice ?? out.price;
      out.priceSource = q?.sellSource ?? null;
    }
    if (!hasCompleteTradeUpPricing(result)) {
      return res.status(422).json({
        error:
          "Missing prices for some inputs or outcomes. Enable Steam or CSFloat in price settings.",
      });
    }
    const quotesOut: Record<string, unknown> = {};
    for (const item of lookupItems) {
      const q = quotes.get(item.key);
      if (q) quotesOut[item.key] = q;
    }
    res.json({ ...result, steamFetchesNeeded, quotes: quotesOut });
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : "Calculation failed" });
  }
});

app.post("/api/data/refresh", async (_req, res) => {
  await refreshData();
  res.json({ ok: true });
});

app.get("/api/tradeups/stats", (_req, res) => {
  initDatabases();
  res.json({
    total: countScannerTradeups() + countSavedTradeups(),
    scannerStored: countScannerTradeups(),
    savedStored: countSavedTradeups(),
    ...getCombineProgress(),
  });
});

app.get("/api/tradeups", (req, res) => {
  initDatabases();
  const sort = String(req.query.sort ?? "profit") as "profit" | "roi" | "profit_chance";
  const pageLimit = Math.min(Math.max(Number(req.query.limit) || 100, 1), 500);
  const pageOffset = Math.max(Number(req.query.offset) || 0, 0);
  const includeTotal = req.query.includeTotal !== "0";
  const sourceRaw = String(req.query.source ?? "scanner");
  const source: TradeupStore = sourceRaw === "saved" ? "saved" : "scanner";
  const { rows, total, hasMore } = listTradeups({
    sort: ["profit", "roi", "profit_chance"].includes(sort) ? sort : "profit",
    minProfit: req.query.minProfit != null ? Number(req.query.minProfit) : undefined,
    minRoi: req.query.minRoi != null ? Number(req.query.minRoi) : undefined,
    minProfitChance:
      req.query.minProfitChance != null ? Number(req.query.minProfitChance) : undefined,
    maxInputCost: req.query.maxInputCost != null ? Number(req.query.maxInputCost) : undefined,
    rarityId: String(req.query.rarity ?? "") || undefined,
    q: String(req.query.q ?? "") || undefined,
    limit: pageLimit,
    offset: pageOffset,
    includeTotal,
    source,
  });
  res.json({
    rows: rows.map((r) => ({
      id: r.id,
      store: source,
      contractType: r.contract_type,
      inputRarity: r.input_rarity,
      outputRarity: r.output_rarity,
      skinName: r.skin_name,
      collectionName: r.collection_name,
      stattrak: r.stattrak === 1,
      inputWear: r.input_wear,
      inputFloat: r.input_float,
      inputCost: r.input_cost,
      expectedValue: r.expected_value,
      profit: r.profit,
      roi: r.roi,
      profitChance: r.profit_chance,
      profitChancePercent: (r.profit_chance ?? 0) * 100,
      scannedAt: r.scanned_at,
    })),
    total,
    limit: pageLimit,
    offset: pageOffset,
    hasMore,
  });
});

app.post("/api/tradeups/save", (req, res) => {
  try {
    initDatabases();
    const { result, inputs } = req.body as {
      result: import("../shared/types.js").TradeUpResult;
      inputs: TradeUpInput[];
    };
    if (!result || !inputs?.length) {
      return res.status(400).json({ error: "result and inputs required" });
    }
    const id = saveCalculatorTradeUp(result, inputs);
    if (id == null) {
      return res.status(422).json({
        error: "Cannot save — missing prices on some inputs or outcomes.",
      });
    }
    res.json({ ok: true, id });
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : "Save failed" });
  }
});

app.delete("/api/tradeups/:id", (req, res) => {
  initDatabases();
  const id = Number(req.params.id);
  const store = parseTradeupStore(req.query.store);
  if (store !== "saved") {
    return res.status(400).json({ error: "Only saved calculator trade-ups can be removed" });
  }
  if (!Number.isFinite(id) || id <= 0) {
    return res.status(400).json({ error: "Invalid id" });
  }
  if (!deleteTradeup(id, "saved")) {
    return res.status(404).json({ error: "Not found" });
  }
  res.json({ ok: true });
});

app.get("/api/tradeups/:id", (req, res) => {
  initDatabases();
  const id = Number(req.params.id);
  const store = parseTradeupStore(req.query.store);
  const row = getTradeup(id, store);
  if (!row) return res.status(404).json({ error: "Not found" });
  res.json({
    ...row,
    result: JSON.parse(row.result_json),
  });
});

app.get("/api/tradeups/:id/load", (req, res) => {
  initDatabases();
  const id = Number(req.params.id);
  const store = parseTradeupStore(req.query.store);
  const row = getTradeup(id, store);
  if (!row) return res.status(404).json({ error: "Not found" });
  const skinsById = getSkinsById();
  const payload = tradeupRowToLoadPayload(row);
  const slots = payload.slots.map((s) => ({
    ...s,
    skin: skinsById.get(s.skinId),
  }));
  res.json({ slots, contractSize: payload.contractSize, result: payload.result });
});

app.post("/api/combiner/sources", (req, res) => {
  const { sources } = req.body as { sources?: string[] };
  if (sources?.length) setCombinerPriceSources(sources);
  res.json({ ok: true, ...getCombineProgress() });
});

app.get("/api/combiner/status", (_req, res) => {
  res.json(getCombineProgress());
});

const clientDir = path.join(__dirname, "../dist/client");
if (process.env.NODE_ENV === "production") {
  app.use(express.static(clientDir));
  app.get("*", (_req, res) => {
    res.sendFile(path.join(clientDir, "index.html"));
  });
}

async function main() {
  initDatabases();
  await loadData();
  const { ensureCsfloatPricesLoaded } = await import("./services/pricing/csfloat.js");
  ensureCsfloatPricesLoaded().catch((err) =>
    console.warn("CSFloat preload failed (will retry on demand):", err)
  );
  startCombinerBackground();

  app.listen(PORT, () => {
    console.log(`CS2 Trade-Up API running on http://localhost:${PORT}`);
  });
}

main().catch(console.error);
