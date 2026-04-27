import fs from 'node:fs';
import path from 'node:path';

import { app } from 'electron';

import { log } from '../logger';

const SCOPE = 'session-shots';

export function getPilotDataRoot(): string {
  return path.join(app.getPath('appData'), 'pilot');
}

/** Session screenshot directory: sessions/SESSION_ID/screenshots. */
export function getSessionScreenshotsDir(sessionId: string): string {
  return path.join(
    getPilotDataRoot(),
    'sessions',
    sessionId,
    'screenshots',
  );
}

/** Write session PNG. Sequence is 1-based in the filename. */
export function saveSessionScreenshot(
  buffer: Buffer,
  sessionId: string,
  sequence: number,
  persist: boolean,
): { filePath: string | null; sequence: number } {
  if (!persist) {
    return { filePath: null, sequence };
  }
  const dir = getSessionScreenshotsDir(sessionId);
  fs.mkdirSync(dir, { recursive: true });
  const name = `${String(sequence).padStart(3, '0')}.png`;
  const fp = path.join(dir, name);
  fs.writeFileSync(fp, buffer);
  log.scope(SCOPE).info('saved session shot %s', fp);
  return { filePath: fp, sequence };
}

/**
 * Removes PNG files under each session's screenshots directory when older than maxAgeMs.
 */
export function deleteSessionPngsOlderThan(maxAgeMs: number): {
  deleted: number;
  errorMessage?: string;
} {
  const sessionsRoot = path.join(getPilotDataRoot(), 'sessions');
  if (!fs.existsSync(sessionsRoot)) {
    return { deleted: 0 };
  }
  const cutoff = Date.now() - maxAgeMs;
  let deleted = 0;
  const errors: string[] = [];
  try {
    const entries = fs.readdirSync(sessionsRoot, { withFileTypes: true });
    for (const ent of entries) {
      if (!ent.isDirectory()) {
        continue;
      }
      const shotDir = path.join(sessionsRoot, ent.name, 'screenshots');
      if (!fs.existsSync(shotDir)) {
        continue;
      }
      for (const f of fs.readdirSync(shotDir)) {
        if (!f.toLowerCase().endsWith('.png')) {
          continue;
        }
        const fp = path.join(shotDir, f);
        try {
          const st = fs.statSync(fp);
          if (st.mtimeMs < cutoff) {
            fs.unlinkSync(fp);
            deleted += 1;
          }
        } catch (e) {
          errors.push(
            `${fp}: ${e instanceof Error ? e.message : String(e)}`,
          );
        }
      }
    }
  } catch (e) {
    return {
      deleted,
      errorMessage: e instanceof Error ? e.message : String(e),
    };
  }
  if (errors.length) {
    log.scope(SCOPE).warn('cleanup partial errors: %s', errors.join('; '));
  }
  log
    .scope(SCOPE)
    .info('cleanup old screenshots: deleted %d file(s)', deleted);
  return {
    deleted,
    errorMessage: errors.length ? errors.slice(0, 3).join('; ') : undefined,
  };
}

/**
 * True if filePath is under APPDATA/pilot/sessions (resolved; rejects path traversal).
 */
export function isPathUnderPilotSessions(absolutePath: string): boolean {
  const base = path.resolve(path.join(getPilotDataRoot(), 'sessions'));
  const target = path.resolve(absolutePath);
  const rel = path.relative(base, target);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}
