import fs from 'node:fs';
import path from 'node:path';

import BetterSqlite from 'better-sqlite3';

import { log } from '../logger';
import { getPilotDataRoot } from './session-screenshots';
import type { TokenUsageInput } from '../../shared/usage-pricing';
import {
  usdForUsage,
  usdToCents,
  usageFromBetaMessageUsage,
} from '../../shared/usage-pricing';
import type {
  UsageDailyBar,
  UsageFooterSnapshot,
  UsageSessionListItem,
} from '../../shared/usage-snapshot';

const SCOPE = 'usage-db';

type SqliteDb = InstanceType<typeof BetterSqlite>;

let dbInstance: SqliteDb | null = null;

function openDb(): SqliteDb {
  if (dbInstance) {
    return dbInstance;
  }
  const root = getPilotDataRoot();
  fs.mkdirSync(root, { recursive: true });
  const fp = path.join(root, 'usage.db');
  const db = new BetterSqlite(fp);
  db.pragma('journal_mode = WAL');
  initSchema(db);
  dbInstance = db;
  log.scope(SCOPE).info('opened %s', fp);
  return db;
}

function initSchema(db: SqliteDb): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      started_at TEXT NOT NULL,
      ended_at TEXT,
      task TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active',
      input_tokens INTEGER NOT NULL DEFAULT 0,
      output_tokens INTEGER NOT NULL DEFAULT 0,
      cache_creation_input_tokens INTEGER NOT NULL DEFAULT 0,
      cache_read_input_tokens INTEGER NOT NULL DEFAULT 0,
      cost_cents INTEGER NOT NULL DEFAULT 0,
      actions_count INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_sessions_started ON sessions(started_at DESC);

    CREATE TABLE IF NOT EXISTS daily_usage (
      date TEXT PRIMARY KEY,
      total_cost_cents INTEGER NOT NULL DEFAULT 0,
      total_actions INTEGER NOT NULL DEFAULT 0,
      total_sessions INTEGER NOT NULL DEFAULT 0
    );
  `);
}

function todayDateStr(): string {
  return new Date().toISOString().slice(0, 10);
}

export function ensureSessionRow(sessionId: string, firstTask: string): void {
  const db = openDb();
  const row = db
    .prepare('SELECT id FROM sessions WHERE id = ?')
    .get(sessionId) as { id: string } | undefined;
  if (row) {
    return;
  }
  const started = new Date().toISOString();
  db.prepare(
    `INSERT INTO sessions (id, started_at, task, status, ended_at)
     VALUES (?, ?, ?, 'active', NULL)`,
  ).run(sessionId, started, firstTask.slice(0, 2000));

  const day = todayDateStr();
  const has = db
    .prepare('SELECT date FROM daily_usage WHERE date = ?')
    .get(day) as { date: string } | undefined;
  if (!has) {
    db.prepare(
      `INSERT INTO daily_usage (date, total_cost_cents, total_actions, total_sessions)
       VALUES (?, 0, 0, 1)`,
    ).run(day);
  } else {
    db.prepare(
      `UPDATE daily_usage SET total_sessions = total_sessions + 1 WHERE date = ?`,
    ).run(day);
  }
}

function addToDailyCost(cents: number, actionsDelta: number): void {
  if (cents === 0 && actionsDelta === 0) {
    return;
  }
  const db = openDb();
  const day = todayDateStr();
  db.prepare(
    `INSERT INTO daily_usage (date, total_cost_cents, total_actions, total_sessions)
     VALUES (?, ?, ?, 0)
     ON CONFLICT(date) DO UPDATE SET
       total_cost_cents = total_cost_cents + excluded.total_cost_cents,
       total_actions = total_actions + excluded.total_actions`,
  ).run(day, cents, actionsDelta);
}

export function recordUsageForSession(
  sessionId: string,
  model: string,
  raw: {
    input_tokens: number;
    output_tokens: number;
    cache_creation_input_tokens: number | null;
    cache_read_input_tokens: number | null;
  },
): { costCents: number; usage: TokenUsageInput } {
  const usage = usageFromBetaMessageUsage(raw);
  const usd = usdForUsage(model, usage);
  const costCents = usdToCents(usd);

  const db = openDb();
  db.prepare(
    `UPDATE sessions SET
      input_tokens = input_tokens + ?,
      output_tokens = output_tokens + ?,
      cache_creation_input_tokens = cache_creation_input_tokens + ?,
      cache_read_input_tokens = cache_read_input_tokens + ?,
      cost_cents = cost_cents + ?
    WHERE id = ?`,
  ).run(
    usage.input_tokens,
    usage.output_tokens,
    usage.cache_creation_input_tokens,
    usage.cache_read_input_tokens,
    costCents,
    sessionId,
  );
  addToDailyCost(costCents, 0);
  return { costCents, usage };
}

/** Non-beta `Message` usage shape (same numeric fields). */
export function recordUsageForSessionStandard(
  sessionId: string,
  model: string,
  raw: {
    input_tokens: number;
    output_tokens: number;
    cache_creation_input_tokens?: number | null;
    cache_read_input_tokens?: number | null;
  },
): { costCents: number } {
  const usage = usageFromBetaMessageUsage({
    input_tokens: raw.input_tokens,
    output_tokens: raw.output_tokens,
    cache_creation_input_tokens: raw.cache_creation_input_tokens ?? 0,
    cache_read_input_tokens: raw.cache_read_input_tokens ?? 0,
  });
  const usd = usdForUsage(model, usage);
  const costCents = usdToCents(usd);
  const db = openDb();
  db.prepare(
    `UPDATE sessions SET
      input_tokens = input_tokens + ?,
      output_tokens = output_tokens + ?,
      cache_creation_input_tokens = cache_creation_input_tokens + ?,
      cache_read_input_tokens = cache_read_input_tokens + ?,
      cost_cents = cost_cents + ?
    WHERE id = ?`,
  ).run(
    usage.input_tokens,
    usage.output_tokens,
    usage.cache_creation_input_tokens,
    usage.cache_read_input_tokens,
    costCents,
    sessionId,
  );
  addToDailyCost(costCents, 0);
  return { costCents };
}

export function addSessionActions(sessionId: string, delta: number): void {
  if (delta <= 0) {
    return;
  }
  const db = openDb();
  db.prepare(
    `UPDATE sessions SET actions_count = actions_count + ? WHERE id = ?`,
  ).run(delta, sessionId);
  addToDailyCost(0, delta);
}

export function finalizeSession(
  sessionId: string,
  status: 'completed' | 'error' | 'killed' | 'max_iterations',
): void {
  const db = openDb();
  db.prepare(
    `UPDATE sessions SET ended_at = ?, status = ? WHERE id = ?`,
  ).run(new Date().toISOString(), status, sessionId);
}

export function getFooterSnapshot(
  sessionId: string | null,
  dailyCapUsd: number,
  monthlyCapUsd: number,
): UsageFooterSnapshot {
  const db = openDb();
  let sessionUsd = 0;
  if (sessionId) {
    const s = db
      .prepare('SELECT cost_cents FROM sessions WHERE id = ?')
      .get(sessionId) as { cost_cents: number } | undefined;
    sessionUsd = (s?.cost_cents ?? 0) / 100;
  }

  const day = todayDateStr();
  const t = db
    .prepare('SELECT total_cost_cents FROM daily_usage WHERE date = ?')
    .get(day) as { total_cost_cents: number } | undefined;
  const todayUsd = (t?.total_cost_cents ?? 0) / 100;

  const ym = todayDateStr().slice(0, 7);
  const monthRows = db
    .prepare(
      `SELECT total_cost_cents FROM daily_usage WHERE substr(date, 1, 7) = ?`,
    )
    .all(ym) as { total_cost_cents: number }[];
  const monthUsd =
    monthRows.reduce((a, r) => a + (r.total_cost_cents ?? 0), 0) / 100;

  const dailyPercent =
    dailyCapUsd > 0 ? Math.min(1, todayUsd / dailyCapUsd) * 100 : 0;
  const monthlyPercent =
    monthlyCapUsd > 0 ? Math.min(1, monthUsd / monthlyCapUsd) * 100 : 0;
  const nearCap = dailyPercent >= 80 || monthlyPercent >= 80;
  const overDailyCap = dailyCapUsd > 0 && todayUsd >= dailyCapUsd;
  const overMonthlyCap = monthlyCapUsd > 0 && monthUsd >= monthlyCapUsd;
  const overCap = overDailyCap || overMonthlyCap;

  return {
    sessionUsd,
    todayUsd,
    monthUsd,
    dailyLimitUsd: dailyCapUsd,
    monthlyLimitUsd: monthlyCapUsd,
    dailyPercent,
    monthlyPercent,
    nearCap,
    overCap,
    overDailyCap,
    overMonthlyCap,
  };
}

export function getLast30DaysBars(): UsageDailyBar[] {
  const db = openDb();
  const out: UsageDailyBar[] = [];
  for (let i = 29; i >= 0; i -= 1) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    const ds = d.toISOString().slice(0, 10);
    const row = db
      .prepare('SELECT total_cost_cents FROM daily_usage WHERE date = ?')
      .get(ds) as { total_cost_cents: number } | undefined;
    out.push({ date: ds, usd: (row?.total_cost_cents ?? 0) / 100 });
  }
  return out;
}

export function listRecentUsageSessions(limit: number): UsageSessionListItem[] {
  const db = openDb();
  return db
    .prepare(
      `SELECT id, started_at, ended_at, task, status, cost_cents, actions_count
       FROM sessions ORDER BY started_at DESC LIMIT ?`,
    )
    .all(limit) as UsageSessionListItem[];
}
