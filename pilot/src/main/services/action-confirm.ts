import { randomUUID } from 'node:crypto';

import { ipcMain } from 'electron';

import { agentState } from '../agent-state';
import { emitAgentEvent } from '../agent-bus';
import { log } from '../logger';
import { getPilotSettings } from './pilot-settings';
import { getActiveWindowTextForContextMatch } from './foreground-window';
import type { Action } from '../../shared/types';

const SCOPE = 'action-confirm';

/** In-memory: chat-area "Confirm actions" switch (not persisted). */
let userWantsActionConfirm = false;

let ipcRegistered = false;

type WaitEntry = {
  resolve: (r: ActionConfirmResult) => void;
  autoTimer: ReturnType<typeof setTimeout> | null;
  killInterval: ReturnType<typeof setInterval> | null;
};

const pending = new Map<string, WaitEntry>();

export type ActionConfirmResult =
  | { type: 'approved' }
  | { type: 'rejected'; userReason?: string }
  | { type: 'killed' };

export function setActionConfirmUserToggle(next: boolean): void {
  userWantsActionConfirm = next;
}

export function getActionConfirmUserToggle(): boolean {
  return userWantsActionConfirm;
}

/**
 * Per-action: manual toggle on, or settings list matches the foreground window title / app.
 */
export async function shouldRequireActionConfirm(): Promise<boolean> {
  if (userWantsActionConfirm) {
    return true;
  }
  const s = getPilotSettings();
  const substrings = s.actionConfirmContextSubstrings;
  if (!Array.isArray(substrings) || substrings.length === 0) {
    return false;
  }
  const hay = (await getActiveWindowTextForContextMatch()).toLowerCase();
  if (!hay) {
    return false;
  }
  return substrings.some(
    (sub) => typeof sub === 'string' && sub.trim().length > 0 && hay.includes(sub.trim().toLowerCase()),
  );
}

function finish(requestId: string, r: ActionConfirmResult): void {
  const w = pending.get(requestId);
  if (!w) {
    return;
  }
  if (w.autoTimer) {
    clearTimeout(w.autoTimer);
  }
  if (w.killInterval) {
    clearInterval(w.killInterval);
  }
  pending.delete(requestId);
  w.resolve(r);
}

export function registerActionConfirmIpc(): void {
  if (ipcRegistered) {
    return;
  }
  ipcMain.removeHandler('pilot:action-confirm-respond');
  ipcMain.handle(
    'pilot:action-confirm-respond',
    (
      _e,
      raw: unknown,
    ): { ok: true } | { ok: false; error: string } => {
      if (!raw || typeof raw !== 'object') {
        return { ok: false, error: 'invalid' };
      }
      const o = raw as { requestId?: unknown; approved?: unknown; userReason?: unknown };
      if (typeof o.requestId !== 'string' || o.requestId.length < 1) {
        return { ok: false, error: 'invalid' };
      }
      if (o.approved !== true && o.approved !== false) {
        return { ok: false, error: 'invalid' };
      }
      if (!pending.has(o.requestId)) {
        return { ok: false, error: 'stale' };
      }
      const reason =
        typeof o.userReason === 'string' && o.userReason.trim()
          ? o.userReason.trim()
          : undefined;
      if (o.approved) {
        finish(o.requestId, { type: 'approved' });
      } else {
        finish(o.requestId, { type: 'rejected', userReason: reason });
      }
      return { ok: true };
    },
  );
  ipcRegistered = true;
  log.scope(SCOPE).info('action confirm IPC registered');
}

/**
 * Emits `action_awaiting_confirm` and blocks until approve, reject, auto-approve, or kill.
 */
export async function waitForUserActionConfirmation(p: {
  planId: string;
  action: Action;
  toolUseId: string;
}): Promise<ActionConfirmResult> {
  const s = getPilotSettings();
  const sec = s.actionConfirmAutoApproveSec;
  const autoAfterSec = typeof sec === 'number' && Number.isFinite(sec) && sec > 0 ? sec : null;

  const requestId = randomUUID();
  const id = randomUUID();
  const ts = new Date().toISOString();

  return new Promise<ActionConfirmResult>((outerResolve) => {
    const w: WaitEntry = {
      resolve: (r) => {
        outerResolve(r);
      },
      autoTimer: null,
      killInterval: null,
    };
    pending.set(requestId, w);

    w.killInterval = setInterval(() => {
      if (agentState.isKilled()) {
        finish(requestId, { type: 'killed' });
      }
    }, 150);

    if (autoAfterSec != null) {
      w.autoTimer = setTimeout(() => {
        finish(requestId, { type: 'approved' });
      }, autoAfterSec * 1000);
    }

    emitAgentEvent({
      type: 'action_awaiting_confirm',
      id,
      requestId,
      planId: p.planId,
      action: p.action,
      toolUseId: p.toolUseId,
      autoApproveAfterSec: autoAfterSec,
      timestamp: ts,
    });
  });
}

export type ActionConfirmStepResult =
  | 'proceed'
  | 'killed'
  | { reject: true; userReason?: string };

/**
 * If confirmation is not required, returns immediately. Otherwise shows the
 * await-confirm card and blocks until approve, reject, auto-approve, or kill.
 */
export async function runActionConfirmIfNeeded(p: {
  planId: string;
  action: Action;
  toolUseId: string;
}): Promise<ActionConfirmStepResult> {
  if (!(await shouldRequireActionConfirm())) {
    return 'proceed';
  }
  const c = await waitForUserActionConfirmation(p);
  if (c.type === 'killed') {
    return 'killed';
  }
  if (c.type === 'rejected') {
    return { reject: true, userReason: c.userReason };
  }
  return 'proceed';
}

export function buildUserRejectedToolText(userReason?: string): string {
  const base =
    'User rejected this action; reconsider your approach. Do not repeat the same action without a clear user-approved change in strategy.';
  if (userReason && userReason.trim().length > 0) {
    return `${base} User note: ${userReason.trim()}`;
  }
  return base;
}
