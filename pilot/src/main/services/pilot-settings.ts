import fs from 'node:fs';
import path from 'node:path';

import { app } from 'electron';

import { log } from '../logger';
import {
  type PilotSettings,
  DEFAULT_PILOT_SETTINGS,
} from '../../shared/pilot-settings';

const SCOPE = 'pilot-settings';

let cached: PilotSettings | null = null;

function settingsPath(): string {
  return path.join(app.getPath('appData'), 'pilot', 'settings.json');
}

export function getPilotSettings(): PilotSettings {
  if (cached) {
    return { ...cached };
  }
  const fp = settingsPath();
  try {
    if (fs.existsSync(fp)) {
      const raw = fs.readFileSync(fp, 'utf8');
      const parsed = JSON.parse(raw) as unknown;
      if (parsed && typeof parsed === 'object') {
        const o = parsed as {
          saveScreenshots?: unknown;
          dailyCapUsd?: unknown;
          monthlyCapUsd?: unknown;
          actionConfirmAutoApproveSec?: unknown;
          actionConfirmContextSubstrings?: unknown;
        };
        const saveScreenshots =
          typeof o.saveScreenshots === 'boolean'
            ? o.saveScreenshots
            : DEFAULT_PILOT_SETTINGS.saveScreenshots;
        const dailyCapUsd =
          typeof o.dailyCapUsd === 'number' &&
          Number.isFinite(o.dailyCapUsd) &&
          o.dailyCapUsd >= 0
            ? o.dailyCapUsd
            : DEFAULT_PILOT_SETTINGS.dailyCapUsd;
        const monthlyCapUsd =
          typeof o.monthlyCapUsd === 'number' &&
          Number.isFinite(o.monthlyCapUsd) &&
          o.monthlyCapUsd >= 0
            ? o.monthlyCapUsd
            : DEFAULT_PILOT_SETTINGS.monthlyCapUsd;
        const actionConfirmAutoApproveSec =
          typeof o.actionConfirmAutoApproveSec === 'number' &&
          Number.isFinite(o.actionConfirmAutoApproveSec) &&
          o.actionConfirmAutoApproveSec >= 0
            ? o.actionConfirmAutoApproveSec
            : DEFAULT_PILOT_SETTINGS.actionConfirmAutoApproveSec;
        let actionConfirmContextSubstrings: string[] =
          DEFAULT_PILOT_SETTINGS.actionConfirmContextSubstrings;
        if (Array.isArray(o.actionConfirmContextSubstrings)) {
          actionConfirmContextSubstrings = o.actionConfirmContextSubstrings
            .map((s) => (typeof s === 'string' ? s.trim() : ''))
            .filter((s) => s.length > 0);
        }
        cached = {
          saveScreenshots,
          dailyCapUsd,
          monthlyCapUsd,
          actionConfirmAutoApproveSec,
          actionConfirmContextSubstrings,
        };
        return { ...cached };
      }
    }
  } catch (e) {
    log
      .scope(SCOPE)
      .warn('read settings failed: %s', e instanceof Error ? e.message : String(e));
  }
  cached = { ...DEFAULT_PILOT_SETTINGS };
  return { ...cached };
}

export function setPilotSettings(patch: Partial<PilotSettings>): PilotSettings {
  const cur = getPilotSettings();
  const next: PilotSettings = {
    saveScreenshots:
      typeof patch.saveScreenshots === 'boolean'
        ? patch.saveScreenshots
        : cur.saveScreenshots,
    dailyCapUsd:
      typeof patch.dailyCapUsd === 'number' &&
      Number.isFinite(patch.dailyCapUsd) &&
      patch.dailyCapUsd >= 0
        ? patch.dailyCapUsd
        : cur.dailyCapUsd,
    monthlyCapUsd:
      typeof patch.monthlyCapUsd === 'number' &&
      Number.isFinite(patch.monthlyCapUsd) &&
      patch.monthlyCapUsd >= 0
        ? patch.monthlyCapUsd
        : cur.monthlyCapUsd,
    actionConfirmAutoApproveSec:
      typeof patch.actionConfirmAutoApproveSec === 'number' &&
      Number.isFinite(patch.actionConfirmAutoApproveSec) &&
      patch.actionConfirmAutoApproveSec >= 0
        ? patch.actionConfirmAutoApproveSec
        : cur.actionConfirmAutoApproveSec,
    actionConfirmContextSubstrings: Array.isArray(
      patch.actionConfirmContextSubstrings,
    )
      ? patch.actionConfirmContextSubstrings
          .map((s) => (typeof s === 'string' ? s.trim() : ''))
          .filter((s) => s.length > 0)
      : cur.actionConfirmContextSubstrings,
  };
  const fp = settingsPath();
  fs.mkdirSync(path.dirname(fp), { recursive: true });
  fs.writeFileSync(fp, JSON.stringify(next, null, 2), 'utf8');
  cached = { ...next };
  log
    .scope(SCOPE)
    .info(
      'settings updated save=%s dailyCap=%s monthCap=%s actionConfirmSec=%s contexts=%d',
      String(next.saveScreenshots),
      String(next.dailyCapUsd),
      String(next.monthlyCapUsd),
      String(next.actionConfirmAutoApproveSec),
      next.actionConfirmContextSubstrings.length,
    );
  return { ...next };
}

/** Reload from disk (e.g. after external edit) — currently unused. */
export function clearPilotSettingsCache(): void {
  cached = null;
}
