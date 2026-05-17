import Database from "better-sqlite3";
import { existsSync, mkdirSync } from "fs";
import path from "path";
import { RARITY_STYLES } from "../shared/rarities.js";
import { hasCompleteTradeUpPricing } from "../shared/tradeup-pricing.js";
import type { TradeUpResult } from "../shared/types.js";

export type TradeupStore = "scanner" | "saved";

const DATA_DIR = path.join(process.cwd(), "data");
const SCANNER_DB_PATH = path.join(DATA_DIR, "scanner.db");
const SAVED_DB_PATH = path.join(DATA_DIR, "saved.db");
const LEGACY_DB_PATH = path.join(DATA_DIR, "tradeups.db");

/** Max background-scanner rows kept in scanner.db (saved.db is never pruned). */
export const MAX_SCANNER_TRADEUPS = Math.max(
  500,
  Number(process.env.COMBINER_MAX_SCANNER_TRADEUPS) || 8_000
);

const dbs: Partial<Record<TradeupStore, Database.Database>> = {};

let legacyMigrated = false;

export function initDatabases(): void {
  getScannerDb();
  getSavedDb();
  if (!legacyMigrated) {
    migrateLegacyTradeupsDb();
    legacyMigrated = true;
  }
}

function openDb(store: TradeupStore): Database.Database {
  const cached = dbs[store];
  if (cached) return cached;

  mkdirSync(DATA_DIR, { recursive: true });
  const dbPath = store === "saved" ? SAVED_DB_PATH : SCANNER_DB_PATH;
  const database = new Database(dbPath);
  database.pragma("journal_mode = WAL");
  migrate(database, store);
  dbs[store] = database;
  return database;
}

export function getScannerDb(): Database.Database {
  return openDb("scanner");
}

export function getSavedDb(): Database.Database {
  return openDb("saved");
}

/** @deprecated Use getScannerDb / getSavedDb */
export function getDb(): Database.Database {
  return getScannerDb();
}

function dbForStore(store: TradeupStore): Database.Database {
  return store === "saved" ? getSavedDb() : getScannerDb();
}

function migrate(database: Database.Database, store: TradeupStore) {
  database.exec(`
    CREATE TABLE IF NOT EXISTS scan_jobs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      status TEXT NOT NULL DEFAULT 'pending',
      options_json TEXT NOT NULL,
      progress INTEGER NOT NULL DEFAULT 0,
      total INTEGER NOT NULL DEFAULT 0,
      found INTEGER NOT NULL DEFAULT 0,
      error TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      finished_at TEXT
    );

    CREATE TABLE IF NOT EXISTS tradeups (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      job_id INTEGER,
      fingerprint TEXT NOT NULL UNIQUE,
      contract_type TEXT NOT NULL,
      input_rarity TEXT NOT NULL,
      output_rarity TEXT NOT NULL,
      skin_name TEXT NOT NULL,
      collection_name TEXT NOT NULL,
      stattrak INTEGER NOT NULL DEFAULT 0,
      input_wear TEXT NOT NULL,
      input_float REAL NOT NULL,
      avg_normalized REAL,
      input_cost REAL,
      expected_value REAL,
      profit REAL,
      roi REAL,
      profit_chance REAL,
      result_json TEXT NOT NULL,
      scanned_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (job_id) REFERENCES scan_jobs(id) ON DELETE SET NULL
    );

    CREATE INDEX IF NOT EXISTS idx_tradeups_profit ON tradeups(profit DESC);
    CREATE INDEX IF NOT EXISTS idx_tradeups_roi ON tradeups(roi DESC);
    CREATE INDEX IF NOT EXISTS idx_tradeups_rarity ON tradeups(input_rarity);
    CREATE INDEX IF NOT EXISTS idx_tradeups_skin ON tradeups(skin_name);

    CREATE INDEX IF NOT EXISTS idx_tradeups_list_profit
      ON tradeups(profit DESC)
      WHERE input_cost > 0 AND expected_value > 0;
    CREATE INDEX IF NOT EXISTS idx_tradeups_list_roi
      ON tradeups(roi DESC)
      WHERE input_cost > 0 AND expected_value > 0;
    CREATE INDEX IF NOT EXISTS idx_tradeups_list_profit_chance
      ON tradeups(profit_chance DESC)
      WHERE input_cost > 0 AND expected_value > 0;

    CREATE TABLE IF NOT EXISTS app_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);

  if (store === "scanner") {
    const purged = database
      .prepare(`SELECT value FROM app_meta WHERE key = 'purged_incomplete_v2'`)
      .get() as { value: string } | undefined;
    if (!purged) {
      purgeIncompleteTradeups(database);
      database
        .prepare(`INSERT OR REPLACE INTO app_meta (key, value) VALUES ('purged_incomplete_v2', '1')`)
        .run();
    }
    const pruned = pruneScannerTradeups(database, MAX_SCANNER_TRADEUPS);
    if (pruned > 2_000) {
      try {
        database.exec("VACUUM");
      } catch {
        /* disk may be tight */
      }
    }
  }

  database.exec(`ANALYZE tradeups`);
}

function migrateLegacyTradeupsDb() {
  const flag = databaseMeta(getSavedDb(), "legacy_split_v1");
  if (flag || !existsSync(LEGACY_DB_PATH)) return;

  const legacy = new Database(LEGACY_DB_PATH, { readonly: true });
  try {
    const rows = legacy.prepare(`SELECT * FROM tradeups`).all() as TradeupRow[];
    for (const row of rows) {
      const payload = rowToUpsert(row);
      if (row.fingerprint.startsWith("calc|")) {
        upsertTradeupInner("saved", payload);
      } else {
        upsertTradeupInner("scanner", payload);
      }
    }
    setDatabaseMeta(getSavedDb(), "legacy_split_v1", "1");
    setDatabaseMeta(getScannerDb(), "legacy_split_v1", "1");
    console.log(`Migrated ${rows.length} trade-ups from tradeups.db → scanner.db + saved.db`);
  } finally {
    legacy.close();
  }
}

function databaseMeta(db: Database.Database, key: string): string | undefined {
  return (db.prepare(`SELECT value FROM app_meta WHERE key = ?`).get(key) as
    | { value: string }
    | undefined)?.value;
}

function setDatabaseMeta(db: Database.Database, key: string, value: string) {
  db.prepare(`INSERT OR REPLACE INTO app_meta (key, value) VALUES (?, ?)`).run(key, value);
}

const TRADEUP_LIST_COLUMNS = `
  id, job_id, fingerprint, contract_type, input_rarity, output_rarity,
  skin_name, collection_name, stattrak, input_wear, input_float, avg_normalized,
  input_cost, expected_value, profit, roi, profit_chance, scanned_at
`.replace(/\s+/g, " ");

function purgeIncompleteTradeups(database: Database.Database) {
  database.exec(`
    DELETE FROM tradeups
    WHERE COALESCE(input_cost, 0) <= 0 OR COALESCE(expected_value, 0) <= 0
  `);
  const rows = database
    .prepare(`SELECT id, result_json FROM tradeups`)
    .all() as { id: number; result_json: string }[];
  const del = database.prepare(`DELETE FROM tradeups WHERE id = ?`);
  for (const row of rows) {
    try {
      const result = JSON.parse(row.result_json) as TradeUpResult;
      if (!hasCompleteTradeUpPricing(result)) del.run(row.id);
    } catch {
      del.run(row.id);
    }
  }
}

export interface ScanJobRow {
  id: number;
  status: string;
  options_json: string;
  progress: number;
  total: number;
  found: number;
  error: string | null;
  created_at: string;
  finished_at: string | null;
}

export interface TradeupRow {
  id: number;
  job_id: number | null;
  fingerprint: string;
  contract_type: string;
  input_rarity: string;
  output_rarity: string;
  skin_name: string;
  collection_name: string;
  stattrak: number;
  input_wear: string;
  input_float: number;
  avg_normalized: number | null;
  input_cost: number | null;
  expected_value: number | null;
  profit: number | null;
  roi: number | null;
  profit_chance: number | null;
  result_json: string;
  scanned_at: string;
}

function rowToUpsert(row: TradeupRow): Omit<TradeupRow, "id" | "scanned_at"> {
  return {
    job_id: row.job_id,
    fingerprint: row.fingerprint,
    contract_type: row.contract_type,
    input_rarity: row.input_rarity,
    output_rarity: row.output_rarity,
    skin_name: row.skin_name,
    collection_name: row.collection_name,
    stattrak: row.stattrak,
    input_wear: row.input_wear,
    input_float: row.input_float,
    avg_normalized: row.avg_normalized,
    input_cost: row.input_cost,
    expected_value: row.expected_value,
    profit: row.profit,
    roi: row.roi,
    profit_chance: row.profit_chance,
    result_json: row.result_json,
  };
}

export function createScanJob(optionsJson: string, total: number): number {
  const d = getScannerDb();
  const r = d
    .prepare(
      `INSERT INTO scan_jobs (status, options_json, total) VALUES ('running', ?, ?)`
    )
    .run(optionsJson, total);
  return Number(r.lastInsertRowid);
}

export function updateScanJob(
  id: number,
  patch: Partial<{
    status: string;
    progress: number;
    found: number;
    error: string;
    finished_at: string;
  }>
) {
  const fields: string[] = [];
  const vals: unknown[] = [];
  for (const [k, v] of Object.entries(patch)) {
    fields.push(`${k} = ?`);
    vals.push(v);
  }
  if (!fields.length) return;
  vals.push(id);
  getScannerDb().prepare(`UPDATE scan_jobs SET ${fields.join(", ")} WHERE id = ?`).run(...vals);
}

export function getScanJob(id: number): ScanJobRow | undefined {
  return getScannerDb().prepare(`SELECT * FROM scan_jobs WHERE id = ?`).get(id) as
    | ScanJobRow
    | undefined;
}

export function pruneScannerTradeups(
  database: Database.Database = getScannerDb(),
  maxRows = MAX_SCANNER_TRADEUPS
): number {
  const { c: count } = database
    .prepare(
      `SELECT COUNT(*) as c FROM tradeups WHERE input_cost > 0 AND expected_value > 0`
    )
    .get() as { c: number };
  const excess = count - maxRows;
  if (excess <= 0) return 0;

  const r = database
    .prepare(
      `DELETE FROM tradeups WHERE id IN (
        SELECT id FROM (
          SELECT id FROM tradeups
          WHERE input_cost > 0 AND expected_value > 0
          ORDER BY profit ASC, roi ASC, profit_chance ASC, id ASC
          LIMIT ?
        )
      )`
    )
    .run(excess);
  return r.changes;
}

export function vacuumScannerDb(): void {
  getScannerDb().exec("VACUUM");
}

function upsertTradeupInner(
  store: TradeupStore,
  row: Omit<TradeupRow, "id" | "scanned_at">
): number {
  const d = dbForStore(store);
  const existing = d
    .prepare(`SELECT id FROM tradeups WHERE fingerprint = ?`)
    .get(row.fingerprint) as { id: number } | undefined;

  if (existing) {
    d.prepare(
      `UPDATE tradeups SET
        job_id = ?, contract_type = ?, input_rarity = ?, output_rarity = ?,
        skin_name = ?, collection_name = ?, stattrak = ?, input_wear = ?, input_float = ?,
        avg_normalized = ?, input_cost = ?, expected_value = ?, profit = ?, roi = ?,
        profit_chance = ?, result_json = ?, scanned_at = datetime('now')
      WHERE id = ?`
    ).run(
      row.job_id,
      row.contract_type,
      row.input_rarity,
      row.output_rarity,
      row.skin_name,
      row.collection_name,
      row.stattrak,
      row.input_wear,
      row.input_float,
      row.avg_normalized,
      row.input_cost,
      row.expected_value,
      row.profit,
      row.roi,
      row.profit_chance,
      row.result_json,
      existing.id
    );
    return existing.id;
  }

  const r = d
    .prepare(
      `INSERT INTO tradeups (
        job_id, fingerprint, contract_type, input_rarity, output_rarity,
        skin_name, collection_name, stattrak, input_wear, input_float, avg_normalized,
        input_cost, expected_value, profit, roi, profit_chance, result_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      row.job_id,
      row.fingerprint,
      row.contract_type,
      row.input_rarity,
      row.output_rarity,
      row.skin_name,
      row.collection_name,
      row.stattrak,
      row.input_wear,
      row.input_float,
      row.avg_normalized,
      row.input_cost,
      row.expected_value,
      row.profit,
      row.roi,
      row.profit_chance,
      row.result_json
    );
  return Number(r.lastInsertRowid);
}

function upsertWithRecovery(store: TradeupStore, row: Omit<TradeupRow, "id" | "scanned_at">): number {
  try {
    return upsertTradeupInner(store, row);
  } catch (e) {
    const err = e as { code?: string };
    if (store === "scanner" && err.code === "SQLITE_FULL") {
      const deleted = pruneScannerTradeups(getScannerDb(), Math.floor(MAX_SCANNER_TRADEUPS * 0.6));
      if (deleted > 0) {
        try {
          vacuumScannerDb();
        } catch {
          /* best effort */
        }
      }
      return upsertTradeupInner(store, row);
    }
    throw e;
  }
}

export function upsertScannerTradeup(row: Omit<TradeupRow, "id" | "scanned_at">): number {
  const id = upsertWithRecovery("scanner", row);
  pruneScannerTradeups();
  return id;
}

export function upsertSavedTradeup(row: Omit<TradeupRow, "id" | "scanned_at">): number {
  return upsertWithRecovery("saved", row);
}

/** @deprecated Use upsertScannerTradeup or upsertSavedTradeup */
export function upsertTradeup(row: Omit<TradeupRow, "id" | "scanned_at">): number {
  if (row.fingerprint.startsWith("calc|")) return upsertSavedTradeup(row);
  return upsertScannerTradeup(row);
}

export interface TradeupListQuery {
  sort?: "profit" | "roi" | "profit_chance";
  minProfit?: number;
  minRoi?: number;
  minProfitChance?: number;
  maxInputCost?: number;
  rarityId?: string;
  q?: string;
  limit?: number;
  offset?: number;
  includeTotal?: boolean;
  source: TradeupStore;
}

export type TradeupListRow = Omit<TradeupRow, "result_json">;

export function listTradeups(query: TradeupListQuery): {
  rows: TradeupListRow[];
  total: number | null;
  limit: number;
  offset: number;
  hasMore: boolean;
} {
  const database = dbForStore(query.source);
  const sortCol =
    query.sort === "roi"
      ? "roi"
      : query.sort === "profit_chance"
        ? "profit_chance"
        : "profit";
  const listIndex =
    sortCol === "roi"
      ? "idx_tradeups_list_roi"
      : sortCol === "profit_chance"
        ? "idx_tradeups_list_profit_chance"
        : "idx_tradeups_list_profit";
  const limit = Math.min(Math.max(query.limit ?? 50, 1), 500);
  const offset = Math.max(query.offset ?? 0, 0);

  const where: string[] = ["input_cost > 0", "expected_value > 0"];
  const params: unknown[] = [];

  if (query.minProfit != null) {
    where.push("profit >= ?");
    params.push(query.minProfit);
  }
  if (query.minRoi != null) {
    where.push("roi >= ?");
    params.push(query.minRoi);
  }
  if (query.minProfitChance != null) {
    where.push("profit_chance >= ?");
    params.push(query.minProfitChance);
  }
  if (query.maxInputCost != null) {
    where.push("input_cost <= ?");
    params.push(query.maxInputCost);
  }
  if (query.rarityId) {
    const rarityName = RARITY_STYLES[query.rarityId]?.name;
    if (rarityName) {
      where.push("input_rarity = ?");
      params.push(rarityName);
    }
  }
  if (query.q) {
    where.push("(skin_name LIKE ? OR collection_name LIKE ?)");
    const like = `%${query.q}%`;
    params.push(like, like);
  }

  const whereSql = where.join(" AND ");
  const includeTotal = query.includeTotal !== false;

  const rows = database
    .prepare(
      `SELECT ${TRADEUP_LIST_COLUMNS} FROM tradeups WHERE ${whereSql} ORDER BY ${sortCol} DESC LIMIT ? OFFSET ?`
    )
    .all(...params, limit, offset) as TradeupListRow[];

  let total: number | null = null;
  if (includeTotal) {
    const countSql = `SELECT COUNT(*) as c FROM tradeups INDEXED BY ${listIndex} WHERE ${whereSql}`;
    total = (database.prepare(countSql).get(...params) as { c: number }).c;
  }

  const hasMore =
    total != null ? offset + rows.length < total : rows.length === limit;

  return { rows, total, limit, offset, hasMore };
}

export function getTradeup(id: number, store?: TradeupStore): TradeupRow | undefined {
  if (store) {
    return dbForStore(store).prepare(`SELECT * FROM tradeups WHERE id = ?`).get(id) as
      | TradeupRow
      | undefined;
  }
  return (
    (getSavedDb().prepare(`SELECT * FROM tradeups WHERE id = ?`).get(id) as TradeupRow | undefined) ??
    (getScannerDb().prepare(`SELECT * FROM tradeups WHERE id = ?`).get(id) as TradeupRow | undefined)
  );
}

export function deleteTradeup(id: number, store: TradeupStore): boolean {
  const r = dbForStore(store).prepare(`DELETE FROM tradeups WHERE id = ?`).run(id);
  return r.changes > 0;
}

export function countScannerTradeups(): number {
  return (
    getScannerDb()
      .prepare(`SELECT COUNT(*) as c FROM tradeups`)
      .get() as { c: number }
  ).c;
}

export function countSavedTradeups(): number {
  return (
    getSavedDb()
      .prepare(`SELECT COUNT(*) as c FROM tradeups`)
      .get() as { c: number }
  ).c;
}

export function countTradeups(): number {
  return countScannerTradeups() + countSavedTradeups();
}
