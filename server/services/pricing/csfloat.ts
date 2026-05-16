import NodeCache from "node-cache";
import { marketHashLookupCandidates } from "../../../shared/pricing.js";

const listCache = new NodeCache({ stdTTL: 600, checkperiod: 120 });

const USD_EUR =
  Number(process.env.USD_EUR_RATE) > 0 ? Number(process.env.USD_EUR_RATE) : 0.93;

let loadPromise: Promise<Map<string, number>> | null = null;

async function loadPriceList(): Promise<Map<string, number>> {
  const cached = listCache.get<Map<string, number>>("eur");
  if (cached) return cached;

  const res = await fetch("https://csfloat.com/api/v1/listings/price-list", {
    headers: { "User-Agent": "CS2-TradeUp-Calculator/1.0" },
  });
  if (!res.ok) throw new Error(`CSFloat price-list HTTP ${res.status}`);

  const rows = (await res.json()) as {
    market_hash_name: string;
    min_price: number;
  }[];

  const map = new Map<string, number>();
  for (const row of rows) {
    if (!row.market_hash_name || row.min_price == null) continue;
    const eur = (row.min_price / 100) * USD_EUR;
    map.set(row.market_hash_name, eur);
  }

  listCache.set("eur", map, 600);
  console.log(`CSFloat price list loaded: ${map.size} items (USD→EUR ×${USD_EUR})`);
  return map;
}

export function ensureCsfloatPricesLoaded(): Promise<Map<string, number>> {
  if (!loadPromise) {
    loadPromise = loadPriceList().catch((err) => {
      loadPromise = null;
      throw err;
    });
  }
  return loadPromise;
}

export function getCsfloatPrice(
  map: Map<string, number>,
  marketHashName: string
): number | null {
  for (const candidate of marketHashLookupCandidates(marketHashName)) {
    const hit = map.get(candidate);
    if (hit != null) return hit;
  }
  return null;
}
