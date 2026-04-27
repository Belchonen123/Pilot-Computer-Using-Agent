import { BrowserWindow } from 'electron';

import { IPC_AGENT_STATUS, IPC_KILL_SWITCH } from '../shared/ipc-channels';
import type { AgentStateSnapshot } from '../shared/types';

export { IPC_AGENT_STATUS, IPC_KILL_SWITCH };

export function sendToAllRenderers(channel: string, ...args: unknown[]): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (win.isDestroyed()) {
      continue;
    }
    win.webContents.send(channel, ...args);
  }
}

export function broadcastAgentState(snapshot: AgentStateSnapshot): void {
  sendToAllRenderers(IPC_AGENT_STATUS, snapshot);
}

export function broadcastKillSwitchTriggered(): void {
  sendToAllRenderers(IPC_KILL_SWITCH);
}
