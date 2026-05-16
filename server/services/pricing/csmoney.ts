/**
 * CS.Money pricing adapted from https://github.com/Soniclev/steam_csmoney
 * Uses inventories.cs.money load_bots_inventory (same URL as their create_csmoney_tasks.py).
 */
import { marketHashLookupCandidates } from "../../../shared/pricing.js";

const INVENTORY_BASE =
  "https://inventories.cs.money/5.0/load_bots_inventory/730";

const STEP = 60;
const MAX_OFFSET = 5000;
const CACHE_TTL_MS = 15 * 60 * 1000;
const USD_EUR =
  Number(process.env.USD_EUR_RATE) > 0 ? Number(process.env.USD_EUR_RATE) : 0.93;

const MAX_BUCKETS = Number(process.env.CSMONEY_MAX_BUCKETS) || 80;
const HIGH_TIER_ONLY = process.env.CSMONEY_HIGH_TIER_ONLY === "1";

let priceMap: Map<string, number> | null = null;
let loadedAt = 0;
let loadPromise: Promise<Map<string, number>> | null = null;
let lastError: string | null = null;

/** Same as steam_csmoney _name_patcher.py — collapse Doppler phases for hash lookup */
export function patchCsmoneyMarketName(marketName: string): string {
  return marketName.replace(
    / Doppler ((Phase \d+)|Sapphire|Ruby|Black Pearl|Emerald)/g,
    " Doppler"
  );
}

interface CsmoneyJsonItem {
  fullName?: string;
  price?: number;
  stackItems?: { id?: number }[];
}

function buildBucketRanges(): { min: number; max: number }[] {
  const buckets: { min: number; max: number }[] = [];

  if (!HIGH_TIER_ONLY) {
    let value = 0.2;
    let step = 0.1;
    while (value < 500 && buckets.length < MAX_BUCKETS) {
      const newValue = Math.round((value + step) * 100) / 100;
      step = value;
      buckets.push({ min: value, max: newValue });
      value = newValue;
    }
  }

  for (let min = HIGH_TIER_ONLY ? 50 : 500; min < 20_000 && buckets.length < MAX_BUCKETS; ) {
    const max = Math.min(min * 2, 20_000);
    buckets.push({ min, max });
    min = max;
  }

  return buckets;
}

function inventoryUrl(minPrice: number, maxPrice: number, offset: number): string {
  const q = new URLSearchParams();
  q.append("hasTradeLock", "false");
  q.append("hasTradeLock", "true");
  q.set("isMarket", "false");
  q.set("limit", String(STEP));
  q.set("minPrice", String(minPrice));
  q.set("maxPrice", String(maxPrice));
  q.set("withStack", "true");
  q.set("offset", String(offset));
  return `${INVENTORY_BASE}?${q}`;
}

async function fetchJson(url: string): Promise<unknown | null> {
  const init: RequestInit = {
    headers: {
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
      Accept: "application/json",
      Referer: "https://cs.money/",
    },
    signal: AbortSignal.timeout(15_000),
  };

  try {
    const res = await fetch(url, init);
    if (!res.ok) return null;
    return res.json();
  } catch {
    return null;
  }
}

function ingestItems(map: Map<string, number>, items: CsmoneyJsonItem[]): void {
  for (const row of items) {
    if (!row.fullName || row.price == null || row.price <= 0) continue;
    const name = patchCsmoneyMarketName(row.fullName);
    const eur = row.price * USD_EUR;
    const prev = map.get(name);
    if (prev == null || eur < prev) map.set(name, eur);
  }
}

async function fetchBucket(min: number, max: number): Promise<boolean> {
  let offset = 0;
  let anyOk = false;

  while (offset <= MAX_OFFSET) {
    const url = inventoryUrl(min, max, offset);
    const data = (await fetchJson(url)) as
      | { items?: CsmoneyJsonItem[]; error?: number }
      | null;

    if (!data) return false;

    if (data.error === 2) break;

    if (!Array.isArray(data.items)) return false;

    anyOk = true;
    if (!priceMap) priceMap = new Map();
    ingestItems(priceMap, data.items);

    if (data.items.length < STEP) break;
    offset += STEP;

    await new Promise((r) => setTimeout(r, 350));
  }

  return anyOk;
}

async function loadAllPrices(): Promise<Map<string, number>> {
  const map = new Map<string, number>();
  priceMap = map;
  const buckets = buildBucketRanges();
  let successBuckets = 0;

  for (const { min, max } of buckets) {
    const ok = await fetchBucket(min, max);
    if (ok) successBuckets++;
    await new Promise((r) => setTimeout(r, 400));
  }

  if (successBuckets === 0) {
    lastError =
      "CS.Money blocked requests (403/timeout). Set CSMONEY_PROXY in .env if you use proxies, or rely on Steam + CSFloat.";
    throw new Error(lastError);
  }

  lastError = null;
  loadedAt = Date.now();
  console.log(
    `CS.Money inventory loaded: ${map.size} names from ${successBuckets}/${buckets.length} price buckets`
  );
  return map;
}

export function getCsmoneyStatus() {
  return {
    loaded: priceMap != null && priceMap.size > 0,
    itemCount: priceMap?.size ?? 0,
    loadedAt,
    lastError,
    highTierOnly: HIGH_TIER_ONLY,
  };
}

export function isCsmoneyAvailable(): boolean {
  if (priceMap && priceMap.size > 0 && Date.now() - loadedAt < CACHE_TTL_MS) return true;
  return false;
}

/** Cached map only — never starts a load (avoids blocking calculator/combiner). */
export function getCsmoneyIfReady(): Map<string, number> | null {
  if (isCsmoneyAvailable() && priceMap) return priceMap;
  return null;
}

export async function ensureCsmoneyPricesLoaded(): Promise<Map<string, number>> {
  if (priceMap && priceMap.size > 0 && Date.now() - loadedAt < CACHE_TTL_MS) {
    return priceMap;
  }

  if (!loadPromise) {
    loadPromise = loadAllPrices().finally(() => {
      loadPromise = null;
    });
  }

  return loadPromise;
}

export function getCsmoneyPrice(
  map: Map<string, number>,
  marketHashName: string
): number | null {
  for (const candidate of marketHashLookupCandidates(marketHashName)) {
    const hit = map.get(candidate);
    if (hit != null) return hit;
    const patched = patchCsmoneyMarketName(candidate);
    if (patched !== candidate) {
      const p = map.get(patched);
      if (p != null) return p;
    }
  }
  return null;
}
