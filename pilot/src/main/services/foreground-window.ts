import { log } from '../logger';

const SCOPE = 'foreground-window';

/**
 * Returns a string combining active window title and app name (when available) for
 * substring matching. Empty if unavailable (permission denied, headless, etc.).
 */
export async function getActiveWindowTextForContextMatch(): Promise<string> {
  try {
    const mod = await import('active-win');
    const activeWin = mod.default;
    const r = await activeWin({ screenRecordingPermission: false } as {
      screenRecordingPermission: boolean;
    });
    if (!r) {
      return '';
    }
    const title = typeof r.title === 'string' ? r.title : '';
    const ownerName =
      r.owner && typeof (r as { owner?: { name?: string } }).owner?.name === 'string'
        ? (r as { owner: { name: string } }).owner.name
        : '';
    return [title, ownerName].filter(Boolean).join(' \u2014 ');
  } catch (e) {
    log
      .scope(SCOPE)
      .warn('active window: %s', e instanceof Error ? e.message : String(e));
    return '';
  }
}
