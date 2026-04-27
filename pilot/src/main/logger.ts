import fs from 'node:fs';
import path from 'node:path';

import { app, ipcMain } from 'electron';
import log from 'electron-log/main';

import { IPC_RENDERER_LOG } from '../shared/ipc-channels';
import type { MainLogLevel } from '../shared/log-levels';

const LOG_SUBDIR = 'pilot';
const LOGS_FOLDER_NAME = 'logs';
const LOG_FILE_PREFIX = 'main';
const RETAIN_DAILY_FILES = 7;

const LIKELY_SECRET =
  /(?:sk-[a-zA-Z0-9]{10,})|(?:ANTHROPIC_API_KEY|apikey|api[_-]?key|authorization)\s*[:=]\s*\S+/i;
const EMBEDDED_B64 = /^[A-Za-z0-9+/=\s]{200,}$/;

/**
 * For logs only: never pass raw API keys, tokens, or full screenshot/base64 payloads.
 * Prefer file paths, dimensions, or a short content hash.
 */
export function sanitizeForLog(value: unknown, depth = 0): unknown {
  if (depth > 8) {
    return '[max-depth]';
  }
  if (value === null || value === undefined) {
    return value;
  }
  if (typeof value === 'string') {
    if (value.length > 12_000) {
      return `[truncated string len=${String(value.length)}]`;
    }
    if (value.startsWith('data:image/') || EMBEDDED_B64.test(value)) {
      return '<redacted: large or binary-like string>';
    }
    if (value.includes('data:image/')) {
      return value.replace(
        /data:image\/[a-zA-Z0-9+.-]+;base64,[A-Za-z0-9+/=]+/g,
        '<redacted: inline image data>',
      );
    }
    if (LIKELY_SECRET.test(value)) {
      return value.replace(LIKELY_SECRET, '[REDACTED]');
    }
    return value;
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }
  if (value instanceof Date) {
    return value;
  }
  if (value instanceof Error) {
    return { name: value.name, message: value.message, stack: value.stack };
  }
  if (Array.isArray(value)) {
    return value.map((v) => sanitizeForLog(v, depth + 1));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (SENSITIVE_KEY_RE.test(k)) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = sanitizeForLog(v, depth + 1);
      }
    }
    return out;
  }
  return String(value);
}

const SENSITIVE_KEY_RE =
  /^(?:password|token|apiKey|api[_-]?key|authorization|secret|anthropic|ANTHROPIC_API_KEY)$/i;

export function getLogsRootDirectory(): string {
  return path.join(app.getPath('appData'), LOG_SUBDIR, LOGS_FOLDER_NAME);
}

function pruneDailyLogsByAge(logsDir: string, keepDays: number): void {
  if (!fs.existsSync(logsDir)) {
    return;
  }
  const cutoff = new Date();
  cutoff.setHours(0, 0, 0, 0);
  cutoff.setDate(cutoff.getDate() - keepDays);
  const re = new RegExp(`^${LOG_FILE_PREFIX}-(\\d{4}-\\d{2}-\\d{2})\\.log$`);
  for (const name of fs.readdirSync(logsDir)) {
    const m = name.match(re);
    if (!m?.[1]) {
      continue;
    }
    const day = m[1];
    const fileDate = new Date(`${day}T12:00:00`);
    if (fileDate < cutoff) {
      try {
        fs.unlinkSync(path.join(logsDir, name));
        log.scope('log').info('pruned old log file %s', name);
      } catch {
        // ignore
      }
    }
  }
}

const LINE_FORMAT =
  '[{y}-{m}-{d} {h}:{i}:{s}] [{level}]{scope} {text}';

/**
 * Call once from `app.whenReady()` before any other `log` usage.
 */
export function initMainProcessLogging(): void {
  const logsDir = getLogsRootDirectory();
  fs.mkdirSync(logsDir, { recursive: true });

  log.transports.file.level = 'silly';
  /** Rotate when file grows beyond this size (bytes). */
  log.transports.file.maxSize = 10 * 1024 * 1024;
  log.transports.file.format = LINE_FORMAT;
  log.transports.file.resolvePathFn = () =>
    path.join(logsDir, `${LOG_FILE_PREFIX}.log`);

  if (app.isPackaged) {
    log.transports.console.level = false;
  } else {
    log.transports.console.level = 'debug';
  }
  log.transports.console.format = LINE_FORMAT;
  log.transports.file.sync = true;

  /**
   * Do not call `log.initialize()` here: it injects `electron-log-preload.js` into
   * every session, which breaks under Webpack (path is not absolute). The renderer
   * uses `src/renderer/logger.ts` → IPC → `registerRendererLogIpc()` instead.
   */
  pruneDailyLogsByAge(logsDir, RETAIN_DAILY_FILES);
}

export { log };

function isMainLogLevel(s: string): s is MainLogLevel {
  return (
    s === 'error' ||
    s === 'warn' ||
    s === 'info' ||
    s === 'verbose' ||
    s === 'debug' ||
    s === 'silly'
  );
}

/**
 * Receives pre-serialized args from the renderer; sanitizes then writes to file.
 */
export function registerRendererLogIpc(): void {
  ipcMain.removeHandler(IPC_RENDERER_LOG);
  ipcMain.handle(IPC_RENDERER_LOG, (_e, raw: unknown) => {
    if (
      !raw ||
      typeof raw !== 'object' ||
      !('level' in raw) ||
      !('scope' in raw) ||
      !('args' in raw)
    ) {
      return;
    }
    const p = raw as Record<string, unknown>;
    const level = p.level;
    const sc = p.scope;
    const args = p.args;
    if (typeof level !== 'string' || !isMainLogLevel(level)) {
      return;
    }
    if (typeof sc !== 'string' || sc.length > 64) {
      return;
    }
    if (!Array.isArray(args)) {
      return;
    }
    const safeArgs: unknown[] = args.map((a) => sanitizeForLog(a));
    const [first, ...rest] = safeArgs.length > 0 ? safeArgs : ['(renderer log)'];
    const head = String(first);
    const scoped = log.scope(`renderer/${sc}`);
    switch (level) {
      case 'error':
        scoped.error(head, ...rest);
        break;
      case 'warn':
        scoped.warn(head, ...rest);
        break;
      case 'info':
        scoped.info(head, ...rest);
        break;
      case 'verbose':
        scoped.verbose(head, ...rest);
        break;
      case 'debug':
        scoped.debug(head, ...rest);
        break;
      case 'silly':
        scoped.silly(head, ...rest);
        break;
    }
  });
}
