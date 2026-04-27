import type { Action } from './types';

/** Human-readable / audit trail stored in `messages.json` (no base64). */
export type PersistedChatEntry =
  | { type: 'user'; id: string; text: string; at: string }
  | { type: 'assistant'; id: string; text: string; at: string }
  | {
      type: 'action';
      id: string;
      planId: string;
      action: Action;
      success: boolean;
      errorMessage?: string;
      /** Absolute path under APPDATA `pilot/sessions/...` when saved. */
      screenshotPath?: string;
      at: string;
    }
  | {
      type: 'status';
      id: string;
      text: string;
      sub?: string;
      tone: 'info' | 'ok' | 'err' | 'warn';
      at: string;
    };

export type PersistedSessionFileV1 = {
  version: 1;
  sessionId: string;
  createdAt: string;
  updatedAt: string;
  /** First user task in this conversation (for history list / search). */
  firstUserMessage: string;
  entries: PersistedChatEntry[];
};

export type SessionListItem = {
  sessionId: string;
  updatedAt: string;
  firstUserMessage: string;
};
