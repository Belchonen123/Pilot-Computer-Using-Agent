import { randomUUID } from 'node:crypto';

import { emitAgentEvent } from '../agent-bus';
import { getPilotSettings } from './pilot-settings';
import { getFooterSnapshot } from './usage-db';

export function emitUsageSnapshotToRenderer(sessionId: string | null): void {
  const s = getPilotSettings();
  const snap = getFooterSnapshot(sessionId, s.dailyCapUsd, s.monthlyCapUsd);
  emitAgentEvent({
    type: 'usage_updated',
    id: randomUUID(),
    ...snap,
    timestamp: new Date().toISOString(),
  });
}
