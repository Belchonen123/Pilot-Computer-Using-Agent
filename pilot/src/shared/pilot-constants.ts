/**
 * Default model for Pilot agent runs. Sonnet 4.6 is strong but costly for computer use
 * (vision-heavy steps). For cheaper local testing, try a computer-use–capable Haiku
 * model from Anthropic’s docs and set it here; verify the same `computer_20251…` tool
 * version the API returns for that model.
 */
export const PILOT_DEFAULT_MODEL = 'claude-sonnet-4-6';

/** Small, cheap model for in-session context compaction summaries. */
export const PILOT_SUMMARY_MODEL = 'claude-3-5-haiku-20241022';

/**
 * Max tool/vision loop iterations per user task (safety + cost). Keeps runaway runs
 * from burning budget; raise for long tasks only.
 */
export const PILOT_DEFAULT_MAX_AGENT_ITERATIONS = 8;
