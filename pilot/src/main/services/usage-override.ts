/**
 * One-shot user override to run one agent task while over a soft cap.
 * Cleared when consumed at the start of a `runAgent` that actually proceeds.
 */
let overrideNextAgentRun = false;

export function setUsageOverrideForNextAgentRun(): void {
  overrideNextAgentRun = true;
}

export function takeUsageOverrideForAgentRun(): boolean {
  if (!overrideNextAgentRun) {
    return false;
  }
  overrideNextAgentRun = false;
  return true;
}
