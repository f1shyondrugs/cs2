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
  normalizeSources,
  getCachedPrice,
  seedKnownPrices,
  countUncachedHashes,
  getPriceConfig,
} from "./services/pricing/index.js";
import { calculateTradeUp, buildMarketHashName } from "../shared/tradeup.js";
import { hasCompleteTradeUpPricing } from "../shared/tradeup-pricing.js";
import type { TradeUpInput } from "../shared/types.js";
import { getDb, listTradeups, getTradeup, countTradeups } from "./db.js";
import {
  startCombinerBackground,
  setCombinerPriceSources,
  getCombineProgress,
  tradeupRowToLoadPayload,
} from "./services/combiner.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = process.env.PORT ?? 3001;

app.use(cors());
app.use(express.json());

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
  const { hashes, sources } = req.body as { hashes?: string[]; sources?: string[] };
  if (!hashes?.length) return res.status(400).json({ error: "hashes required" });
  const unique = [...new Set(hashes)].slice(0, 60);
  const quotes = await getQuotesForHashes(unique, sources);
  const out: Record<string, unknown> = {};
  const prices: Record<string, number | null> = {};
  for (const h of unique) {
    const q = quotes.get(h);
    out[h] = q ?? {
      marketHashName: h,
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
    prices[h] = q?.buyPrice ?? null;
  }
  res.json({ quotes: out, prices, fetched: unique.length });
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

function draftOutcomeHashes(
  inputs: TradeUpInput[],
  skinsById: ReturnType<typeof getSkinsById>,
  collectionsById: ReturnType<typeof getCollectionsById>,
  goldPoolsByCollectionId: ReturnType<typeof getGoldPoolsByCollectionId>
): string[] {
  const draft = calculateTradeUp(
    inputs,
    skinsById,
    collectionsById,
    new Map(),
    goldPoolsByCollectionId
  );
  return draft.outcomes.map((o) => o.marketHashName);
}

app.post("/api/tradeup/outcome-hashes", (req, res) => {
  try {
    const { inputs } = req.body as { inputs: TradeUpInput[] };
    if (!inputs?.length) return res.status(400).json({ error: "inputs required" });
    const hashes = draftOutcomeHashes(
      inputs,
      getSkinsById(),
      getCollectionsById(),
      getGoldPoolsByCollectionId()
    );
    const uncached = countUncachedHashes(hashes);
    res.json({ hashes, uncached });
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
    const outcomeHashes = draftOutcomeHashes(
      inputs,
      skinsById,
      collectionsById,
      goldPoolsByCollectionId
    );
    const inputHashes = inputs.map((inp) => {
      const skin = skinsById.get(inp.skinId);
      if (!skin) return null;
      return buildMarketHashName(skin.name, inp.wear, inp.stattrak ?? false);
    }).filter(Boolean) as string[];

    const allHashes = [...new Set([...inputHashes, ...outcomeHashes])];
    const steamFetchesNeeded = countUncachedHashes(allHashes);

    const { sources: priceSources } = req.body as { sources?: string[] };
    const normalized = normalizeSources(priceSources);
    const quoteTimeoutMs = 45_000;
    const quotes = await Promise.race([
      getQuotesForHashes(allHashes, normalized),
      new Promise<never>((_, reject) => {
        setTimeout(
          () =>
            reject(
              new Error(
                "Price lookup timed out — CSFloat may still be loading; try again in a moment."
              )
            ),
          quoteTimeoutMs
        );
      }),
    ]);
    const prices = new Map<string, number>();
    const inputHashSet = new Set(inputHashes);
    const outcomeHashSet = new Set(outcomeHashes);
    for (const hash of inputHashSet) {
      const q = quotes.get(hash);
      if (q?.buyPrice != null) prices.set(hash, q.buyPrice);
    }
    for (const hash of outcomeHashSet) {
      const q = quotes.get(hash);
      if (q?.sellPrice != null) prices.set(hash, q.sellPrice);
    }
    const result = calculateTradeUp(
      inputs,
      skinsById,
      collectionsById,
      prices,
      goldPoolsByCollectionId
    );
    for (const inp of result.inputs) {
      const q = quotes.get(inp.marketHashName);
      inp.price = q?.buyPrice ?? inp.price;
      inp.priceSource = q?.buySource ?? null;
    }
    for (const out of result.outcomes) {
      const q = quotes.get(out.marketHashName);
      out.price = q?.sellPrice ?? out.price;
      out.priceSource = q?.sellSource ?? null;
    }
    if (!hasCompleteTradeUpPricing(result)) {
      return res.status(422).json({
        error:
          "Missing prices for some inputs or outcomes. Enable CSFloat, wait for Steam cache, or try different sources.",
      });
    }
    const quotesOut: Record<string, unknown> = {};
    for (const hash of allHashes) {
      const q = quotes.get(hash);
      if (q) quotesOut[hash] = q;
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
  getDb();
  res.json({ total: countTradeups(), ...getCombineProgress() });
});

app.get("/api/tradeups", (req, res) => {
  getDb();
  const sort = String(req.query.sort ?? "profit") as "profit" | "roi" | "profit_chance";
  const pageLimit = Math.min(Math.max(Number(req.query.limit) || 100, 1), 500);
  const pageOffset = Math.max(Number(req.query.offset) || 0, 0);
  const includeTotal = req.query.includeTotal !== "0";
  const idsRaw = String(req.query.ids ?? "").trim();
  const ids = idsRaw
    ? idsRaw
        .split(",")
        .map((s) => Number(s.trim()))
        .filter((n) => Number.isFinite(n) && n > 0)
    : undefined;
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
    ids,
  });
  res.json({
    rows: rows.map((r) => ({
      id: r.id,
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

app.get("/api/tradeups/:id", (req, res) => {
  getDb();
  const id = Number(req.params.id);
  const row = getTradeup(id);
  if (!row) return res.status(404).json({ error: "Not found" });
  res.json({
    ...row,
    result: JSON.parse(row.result_json),
  });
});

app.get("/api/tradeups/:id/load", (req, res) => {
  getDb();
  const id = Number(req.params.id);
  const row = getTradeup(id);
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
  getDb();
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
