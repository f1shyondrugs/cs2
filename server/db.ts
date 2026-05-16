import Database from "better-sqlite3";
import { RARITY_STYLES } from "../shared/rarities.js";
import { hasCompleteTradeUpPricing } from "../shared/tradeup-pricing.js";
import type { TradeUpResult } from "../shared/types.js";
import path from "path";
import { mkdirSync } from "fs";

const DB_PATH = path.join(process.cwd(), "data", "tradeups.db");

let db: Database.Database | null = null;

export function getDb(): Database.Database {
  if (!db) {
    mkdirSync(path.dirname(DB_PATH), { recursive: true });
    db = new Database(DB_PATH);
    db.pragma("journal_mode = WAL");
    migrate(db);
  }
  return db;
}

function migrate(database: Database.Database) {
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

  const purged = database
    .prepare(`SELECT value FROM app_meta WHERE key = 'purged_incomplete_v2'`)
    .get() as { value: string } | undefined;
  if (!purged) {
    purgeIncompleteTradeups(database);
    database
      .prepare(`INSERT OR REPLACE INTO app_meta (key, value) VALUES ('purged_incomplete_v2', '1')`)
      .run();
  }

  database.exec(`ANALYZE tradeups`);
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

export function createScanJob(optionsJson: string, total: number): number {
  const d = getDb();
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
  getDb().prepare(`UPDATE scan_jobs SET ${fields.join(", ")} WHERE id = ?`).run(...vals);
}

export function getScanJob(id: number): ScanJobRow | undefined {
  return getDb().prepare(`SELECT * FROM scan_jobs WHERE id = ?`).get(id) as
    | ScanJobRow
    | undefined;
}

export function upsertTradeup(row: Omit<TradeupRow, "id" | "scanned_at">): number {
  const d = getDb();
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
  /** When false, skips COUNT(*) (much faster for pagination). */
  includeTotal?: boolean;
  /** Restrict to these trade-up row ids (watchlist). */
  ids?: number[];
}

export type TradeupListRow = Omit<TradeupRow, "result_json">;

export function listTradeups(query: TradeupListQuery): {
  rows: TradeupListRow[];
  total: number | null;
  limit: number;
  offset: number;
  hasMore: boolean;
} {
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

  if (query.ids && query.ids.length === 0) {
    return { rows: [], total: 0, limit, offset, hasMore: false };
  }

  const where: string[] = [
    "input_cost > 0",
    "expected_value > 0",
  ];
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
  if (query.ids?.length) {
    where.push(`id IN (${query.ids.map(() => "?").join(",")})`);
    params.push(...query.ids);
  }

  const whereSql = where.join(" AND ");
  const includeTotal = query.includeTotal !== false;

  const rows = getDb()
    .prepare(
      `SELECT ${TRADEUP_LIST_COLUMNS} FROM tradeups WHERE ${whereSql} ORDER BY ${sortCol} DESC LIMIT ? OFFSET ?`
    )
    .all(...params, limit, offset) as TradeupListRow[];

  let total: number | null = null;
  if (includeTotal) {
    total = (
      getDb()
        .prepare(
          `SELECT COUNT(*) as c FROM tradeups INDEXED BY ${listIndex} WHERE ${whereSql}`
        )
        .get(...params) as { c: number }
    ).c;
  }

  const hasMore =
    total != null ? offset + rows.length < total : rows.length === limit;

  return {
    rows,
    total,
    limit,
    offset,
    hasMore,
  };
}

export function getTradeup(id: number): TradeupRow | undefined {
  return getDb().prepare(`SELECT * FROM tradeups WHERE id = ?`).get(id) as
    | TradeupRow
    | undefined;
}

export function deleteTradeup(id: number): boolean {
  const r = getDb().prepare(`DELETE FROM tradeups WHERE id = ?`).run(id);
  return r.changes > 0;
}

export function countTradeups(): number {
  return (getDb().prepare(`SELECT COUNT(*) as c FROM tradeups`).get() as { c: number }).c;
}
