import NodeCache from "node-cache";
import type { PriceSourceId } from "../../../shared/pricing.js";
import { marketHashLookupCandidates } from "../../../shared/pricing.js";

const cache = new NodeCache({ stdTTL: 300, checkperiod: 60 });
const API_KEY = process.env.CS2_SH_API_KEY?.trim() || "";
const USD_EUR =
  Number(process.env.USD_EUR_RATE) > 0 ? Number(process.env.USD_EUR_RATE) : 0.93;

const CS2SH_SOURCE_MAP: Partial<Record<PriceSourceId, string>> = {
  skinport: "skinport",
  buff: "buff",
  steam: "steam",
  csfloat: "csfloat",
};

interface Cs2shMarketRow {
  ask?: number;
  median_ask?: number;
}

interface Cs2shItem {
  market_hash_name?: string;
  skinport?: Cs2shMarketRow;
  buff?: Cs2shMarketRow;
  steam?: Cs2shMarketRow;
  csfloat?: Cs2shMarketRow;
}

export function isCs2shConfigured(): boolean {
  return Boolean(API_KEY);
}

function rowToEur(row?: Cs2shMarketRow): number | null {
  if (!row) return null;
  const usd = row.ask ?? row.median_ask;
  if (usd == null || usd <= 0) return null;
  return usd * USD_EUR;
}

export async function fetchCs2shPrices(
  hashes: string[],
  sources: PriceSourceId[]
): Promise<Map<string, Partial<Record<PriceSourceId, number | null>>>> {
  const result = new Map<string, Partial<Record<PriceSourceId, number | null>>>();
  if (!API_KEY || hashes.length === 0) return result;

  const wanted = sources.filter((s) => CS2SH_SOURCE_MAP[s]);
  if (!wanted.length) return result;

  const uncached = hashes.filter((h) => !cache.has(h));
  if (uncached.length) {
    const batch = uncached.slice(0, 100);
    try {
      const res = await fetch("https://api.cs2.sh/v1/prices/latest", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${API_KEY}`,
          "Content-Type": "application/json",
          "Accept-Encoding": "gzip",
        },
        body: JSON.stringify({ items: batch }),
      });
      if (res.ok) {
        const data = (await res.json()) as { items?: Record<string, Cs2shItem> };
        for (const [name, item] of Object.entries(data.items ?? {})) {
          const bySource: Partial<Record<PriceSourceId, number | null>> = {};
          for (const src of wanted) {
            const key = CS2SH_SOURCE_MAP[src] as keyof Cs2shItem;
            bySource[src] = rowToEur(item[key] as Cs2shMarketRow | undefined);
          }
          cache.set(name, bySource, 300);
        }
      }
    } catch (err) {
      console.warn("CS2.SH batch fetch failed:", err);
    }
  }

  for (const hash of hashes) {
    const bySource: Partial<Record<PriceSourceId, number | null>> = {};
    for (const candidate of marketHashLookupCandidates(hash)) {
      const hit = cache.get<Partial<Record<PriceSourceId, number | null>>>(candidate);
      if (hit) {
        for (const src of wanted) {
          if (hit[src] != null) bySource[src] = hit[src];
        }
      }
    }
    result.set(hash, bySource);
  }

  return result;
}
