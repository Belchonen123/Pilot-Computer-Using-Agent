import type { PilotBridge } from './pilot-types';

export type { PilotBridge } from './pilot-types';

export function getPilotBridge(): PilotBridge | undefined {
  return typeof window !== 'undefined' ? window.pilot : undefined;
}
