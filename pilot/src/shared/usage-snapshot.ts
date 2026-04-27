/**
 * Cross-process types for the usage / cost footers and settings Usage tab.
 * Persisted data lives in main (`usage.db`); these shapes match IPC payloads.
 */

export type UsageFooterSnapshot = {
  sessionUsd: number;
  todayUsd: number;
  monthUsd: number;
  dailyLimitUsd: number;
  monthlyLimitUsd: number;
  dailyPercent: number;
  monthlyPercent: number;
  /** At or over 80% of either cap. */
  nearCap: boolean;
  /** Over 100% of a cap (tasks may be blocked without override). */
  overCap: boolean;
  overDailyCap: boolean;
  overMonthlyCap: boolean;
};

export type UsageDailyBar = { date: string; usd: number };

export type UsageSessionListItem = {
  id: string;
  started_at: string;
  ended_at: string | null;
  task: string;
  status: string;
  cost_cents: number;
  actions_count: number;
};

export type UsageDetailResponse = {
  footer: UsageFooterSnapshot;
  bars: UsageDailyBar[];
  recentSessions: UsageSessionListItem[];
};
