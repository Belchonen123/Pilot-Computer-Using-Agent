import fs from 'node:fs';
import path from 'node:path';

import { log } from '../logger';
import type {
  PersistedSessionFileV1,
  SessionListItem,
} from '../../shared/persisted-session';
import { getPilotDataRoot } from './session-screenshots';

const SCOPE = 'session-msgs';

const MESSAGES_NAME = 'messages.json';

const UUID_RE =
/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isSafeSessionId(id: string): boolean {
  return !id.includes('..') && !/[/\\]/.test(id) && UUID_RE.test(id);
}

export function getSessionDataDir(sessionId: string): string {
  if (!isSafeSessionId(sessionId)) {
    throw new Error('invalid session id');
  }
  return path.join(getPilotDataRoot(), 'sessions', sessionId);
}

export function getMessagesJsonPath(sessionId: string): string {
  return path.join(getSessionDataDir(sessionId), MESSAGES_NAME);
}

export function ensureSessionDataDir(sessionId: string): string {
  const dir = getSessionDataDir(sessionId);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function readSessionFile(
  sessionId: string,
): PersistedSessionFileV1 | null {
  if (!isSafeSessionId(sessionId)) {
    return null;
  }
  const fp = getMessagesJsonPath(sessionId);
  if (!fs.existsSync(fp)) {
    return null;
  }
  try {
    const raw = fs.readFileSync(fp, 'utf8');
    const parsed: unknown = JSON.parse(raw) as unknown;
    if (!isPersistedV1(parsed)) {
      return null;
    }
    if (parsed.sessionId !== sessionId) {
      return null;
    }
    return parsed;
  } catch (e) {
    log
      .scope(SCOPE)
      .warn('read %s: %s', fp, e instanceof Error ? e.message : String(e));
    return null;
  }
}

function isPersistedV1(x: unknown): x is PersistedSessionFileV1 {
  if (!x || typeof x !== 'object') {
    return false;
  }
  const o = x as Record<string, unknown>;
  return (
    o.version === 1 &&
    typeof o.sessionId === 'string' &&
    typeof o.createdAt === 'string' &&
    typeof o.updatedAt === 'string' &&
    typeof o.firstUserMessage === 'string' &&
    Array.isArray(o.entries)
  );
}

export function writeSessionFile(data: PersistedSessionFileV1): void {
  if (!isSafeSessionId(data.sessionId)) {
    throw new Error('invalid session id');
  }
  ensureSessionDataDir(data.sessionId);
  const fp = getMessagesJsonPath(data.sessionId);
  const next: PersistedSessionFileV1 = {
    ...data,
    updatedAt: new Date().toISOString(),
  };
  fs.writeFileSync(fp, JSON.stringify(next, null, 2), 'utf8');
  log.scope(SCOPE).info('wrote %s', fp);
}

/**
 * Newest `messages.json` first (by mtime, then by filename).
 */
export function listRecentSessions(limit: number): SessionListItem[] {
  const root = path.join(getPilotDataRoot(), 'sessions');
  if (!fs.existsSync(root)) {
    return [];
  }
  const withMeta: { id: string; mtime: number; first: string }[] = [];
  for (const ent of fs.readdirSync(root, { withFileTypes: true })) {
    if (!ent.isDirectory() || !isSafeSessionId(ent.name)) {
      continue;
    }
    const mp = getMessagesJsonPath(ent.name);
    if (!fs.existsSync(mp)) {
      continue;
    }
    try {
      const st = fs.statSync(mp);
      const data = readSessionFile(ent.name);
      if (!data) {
        continue;
      }
      withMeta.push({
        id: ent.name,
        mtime: st.mtimeMs,
        first: data.firstUserMessage,
      });
    } catch {
      // skip
    }
  }
  withMeta.sort((a, b) => b.mtime - a.mtime);
  return withMeta.slice(0, limit).map((m) => ({
    sessionId: m.id,
    updatedAt: new Date(m.mtime).toISOString(),
    firstUserMessage: m.first,
  }));
}

/**
 * Delete every subdirectory under `pilot/sessions` (entire per-session data).
 */
export function clearAllSessionsOnDisk(): { ok: true } | { ok: false; error: string } {
  const root = path.join(getPilotDataRoot(), 'sessions');
  if (!fs.existsSync(root)) {
    return { ok: true };
  }
  try {
    for (const ent of fs.readdirSync(root, { withFileTypes: true })) {
      if (!ent.isDirectory()) {
        continue;
      }
      if (!isSafeSessionId(ent.name)) {
        continue;
      }
      const p = path.join(root, ent.name);
      fs.rmSync(p, { recursive: true, force: true });
    }
    log.scope(SCOPE).info('cleared all session dirs under %s', root);
    return { ok: true };
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error ? e.message : String(e),
    };
  }
}
