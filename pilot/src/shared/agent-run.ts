/**
 * Result of {@link runAgentTest} / {@link AgentSession.run} (serializable for IPC).
 */
export type AgentRunResult = {
  sessionId: string;
  status: 'completed' | 'killed' | 'max_iterations' | 'error';
  summary: string;
  actionsTaken: number;
  durationMs: number;
  inputTokens: number;
  outputTokens: number;
  /**
   * Rough USD cost from token counts (no cache pricing). Tied to
   * `SONNET_46_USD_PER_MILLION` in the agent service.
   */
  estimatedCostUsd: number;
};
