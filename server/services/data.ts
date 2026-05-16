import { readFile, writeFile, mkdir } from "fs/promises";
import { existsSync } from "fs";
import path from "path";
import type { Collection, Crate, Skin } from "../../shared/types.js";
import type { GoldOutcomeCandidate } from "../../shared/tradeup.js";
import { COVERT_RARITY_ID } from "../../shared/contract.js";
import { EXTRAORDINARY_RARITY } from "../../shared/rarities.js";

const DATA_DIR = path.join(process.cwd(), "data");
const SKINS_URL =
  "https://raw.githubusercontent.com/ByMykel/CSGO-API/main/public/api/en/skins.json";
const COLLECTIONS_URL =
  "https://raw.githubusercontent.com/ByMykel/CSGO-API/main/public/api/en/collections.json";
const CRATES_URL =
  "https://raw.githubusercontent.com/ByMykel/CSGO-API/main/public/api/en/crates.json";

let skinsById = new Map<string, Skin>();
let collectionsById = new Map<string, Collection>();
let cratesById = new Map<string, Crate>();
let goldPoolsByCollectionId = new Map<string, GoldOutcomeCandidate[]>();
let searchableSkins: Skin[] = [];

export function getSkinsById() {
  return skinsById;
}

export function getCollectionsById() {
  return collectionsById;
}

export function getGoldPoolsByCollectionId() {
  return goldPoolsByCollectionId;
}

export function getSearchableSkins() {
  return searchableSkins;
}

function buildGoldPools(
  collections: Collection[],
  crates: Crate[],
  skinsByIdMap: Map<string, Skin>
): Map<string, GoldOutcomeCandidate[]> {
  const cratesByIdLocal = new Map(crates.map((c) => [c.id, c]));
  const pools = new Map<string, GoldOutcomeCandidate[]>();

  for (const col of collections) {
    const crateIds = col.crates?.map((c) => c.id) ?? [];
    const seen = new Set<string>();
    const pool: GoldOutcomeCandidate[] = [];

    for (const crateId of crateIds) {
      const crate = cratesByIdLocal.get(crateId);
      for (const item of crate?.contains_rare ?? []) {
        if (seen.has(item.id)) continue;
        seen.add(item.id);
        const full = skinsByIdMap.get(item.id);
        const name = full?.name ?? item.name;
        if (!name.startsWith("★")) continue;
        pool.push({
          skinId: item.id,
          name,
          image: full?.image ?? item.image ?? "",
          rarity: { ...EXTRAORDINARY_RARITY, color: EXTRAORDINARY_RARITY.color },
          min_float: full?.min_float ?? 0,
          max_float: full?.max_float ?? 1,
          isGlove: full?.category?.id === "sfui_invpanel_filter_gloves",
        });
      }
    }

    if (pool.length) pools.set(col.id, pool);
  }

  return pools;
}

function isSearchableWeaponSkin(s: Skin, tradeableCollectionIds: Set<string>): boolean {
  if (s.souvenir) return false;
  if (s.name.startsWith("★")) return false;
  if (s.category?.id === "sfui_invpanel_filter_gloves") return false;
  if ((s.collections?.length ?? 0) === 0) return false;

  if (s.rarity.id === COVERT_RARITY_ID) {
    return s.collections.some((c) => tradeableCollectionIds.has(c.id));
  }

  return true;
}

export async function loadData(): Promise<void> {
  await mkdir(DATA_DIR, { recursive: true });
  const skinsPath = path.join(DATA_DIR, "skins.json");
  const collectionsPath = path.join(DATA_DIR, "collections.json");
  const cratesPath = path.join(DATA_DIR, "crates.json");

  let skins: Skin[];
  let collections: Collection[];
  let crates: Crate[];

  const hasCache =
    existsSync(skinsPath) && existsSync(collectionsPath) && existsSync(cratesPath);

  if (hasCache) {
    skins = JSON.parse(await readFile(skinsPath, "utf-8"));
    collections = JSON.parse(await readFile(collectionsPath, "utf-8"));
    crates = JSON.parse(await readFile(cratesPath, "utf-8"));
    console.log("Loaded cached skin data from disk");
  } else {
    console.log("Fetching skin data from ByMykel CSGO-API...");
    const [skinsRes, collectionsRes, cratesRes] = await Promise.all([
      fetch(SKINS_URL),
      fetch(COLLECTIONS_URL),
      fetch(CRATES_URL),
    ]);
    if (!skinsRes.ok || !collectionsRes.ok || !cratesRes.ok) {
      throw new Error("Failed to fetch skin data");
    }
    skins = (await skinsRes.json()) as Skin[];
    collections = (await collectionsRes.json()) as Collection[];
    crates = (await cratesRes.json()) as Crate[];
    await writeFile(skinsPath, JSON.stringify(skins));
    await writeFile(collectionsPath, JSON.stringify(collections));
    await writeFile(cratesPath, JSON.stringify(crates));
    console.log(
      `Cached ${skins.length} skins, ${collections.length} collections, ${crates.length} crates`
    );
  }

  skinsById = new Map(skins.map((s) => [s.id, s]));
  collectionsById = new Map(collections.map((c) => [c.id, c]));
  cratesById = new Map(crates.map((c) => [c.id, c]));
  goldPoolsByCollectionId = buildGoldPools(collections, crates, skinsById);

  const tradeableCollectionIds = new Set(goldPoolsByCollectionId.keys());
  searchableSkins = skins.filter((s) => isSearchableWeaponSkin(s, tradeableCollectionIds));

  const goldCollections = goldPoolsByCollectionId.size;
  const covertSearchable = searchableSkins.filter((s) => s.rarity.id === COVERT_RARITY_ID).length;
  console.log(
    `Gold trade-up pools: ${goldCollections} collections, ${covertSearchable} searchable Coverts`
  );
}

export async function refreshData(): Promise<void> {
  const [skinsRes, collectionsRes, cratesRes] = await Promise.all([
    fetch(SKINS_URL),
    fetch(COLLECTIONS_URL),
    fetch(CRATES_URL),
  ]);
  const skins = (await skinsRes.json()) as Skin[];
  const collections = (await collectionsRes.json()) as Collection[];
  const crates = (await cratesRes.json()) as Crate[];
  await writeFile(path.join(DATA_DIR, "skins.json"), JSON.stringify(skins));
  await writeFile(path.join(DATA_DIR, "collections.json"), JSON.stringify(collections));
  await writeFile(path.join(DATA_DIR, "crates.json"), JSON.stringify(crates));
  await loadData();
}
