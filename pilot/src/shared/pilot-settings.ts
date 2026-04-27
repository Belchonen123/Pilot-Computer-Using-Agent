/**
 * Pilot user preferences (persisted in the main process; mirrored in renderer for UI).
 */
export type PilotSettings = {
  /** When false, agent screenshots are sent to the model but not written under sessions/. */
  saveScreenshots: boolean;
  /** Daily soft cap in USD (default $5). */
  dailyCapUsd: number;
  /** Monthly soft cap in USD (default $100). */
  monthlyCapUsd: number;
  /**
   * Auto-approve pending actions after this many seconds. `0` disables (no auto-approve);
   * default 10. Applies when “Confirm actions” (or a context match) is active.
   */
  actionConfirmAutoApproveSec: number;
  /**
   * If the foreground window title or app name contains one of these (case-insensitive),
   * the next run requires confirmation for each action, same as turning on the chat toggle.
   */
  actionConfirmContextSubstrings: string[];
};

export const DEFAULT_PILOT_SETTINGS: PilotSettings = {
  saveScreenshots: true,
  dailyCapUsd: 5,
  monthlyCapUsd: 100,
  actionConfirmAutoApproveSec: 10,
  actionConfirmContextSubstrings: [],
};

export type PilotCleanupResult = {
  /** Number of PNG files removed. */
  deleted: number;
  errorMessage?: string;
};
