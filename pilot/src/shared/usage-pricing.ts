/**
 * Token pricing (USD per 1,000,000 tokens). Update when Anthropic changes list prices;
 * @see https://docs.anthropic.com/en/docs/about-claude/pricing
 *
 * **Prompt cache** (5-minute TTL): cache-write tokens are billed at `cacheWriteMultiplier` ×
 * the base **input** $/M; cache-read at `cacheReadMultiplier` × input $/M.
 * This matches the common Anthropic pattern (1.25× and 0.1× of input price for Sonnet class).
 */
export const SONNET_4_6_USD_PER_MILLION = {
  input: 3,
  output: 15,
  /** Applied to `cache_creation_input_tokens` (× input $/M). */
  cacheWriteMultiplier: 1.25,
  /** Applied to `cache_read_input_tokens` (× input $/M). */
  cacheReadMultiplier: 0.1,
} as const;

/**
 * Claude 3.5 Haiku — used for in-session context compaction only.
 * Update from Anthropic’s pricing table when you change the summary model.
 */
export const HAIKU_3_5_USD_PER_MILLION = {
  input: 1,
  output: 5,
  cacheWriteMultiplier: 1.25,
  cacheReadMultiplier: 0.1,
} as const;

export type TokenUsageInput = {
  input_tokens: number;
  output_tokens: number;
  cache_creation_input_tokens: number;
  cache_read_input_tokens: number;
};

type Pricing = {
  input: number;
  output: number;
  cacheWriteMultiplier: number;
  cacheReadMultiplier: number;
};

function computeUsdWithPricing(p: Pricing, u: TokenUsageInput): number {
  const inTok = u.input_tokens;
  const outTok = u.output_tokens;
  const cW = u.cache_creation_input_tokens;
  const cR = u.cache_read_input_tokens;
  return (
    (inTok * p.input) / 1_000_000 +
    (outTok * p.output) / 1_000_000 +
    (cW * p.input * p.cacheWriteMultiplier) / 1_000_000 +
    (cR * p.input * p.cacheReadMultiplier) / 1_000_000
  );
}

/** Choose pricing tier from a Messages API `model` string. */
export function usdForUsage(model: string, u: TokenUsageInput): number {
  const m = model.toLowerCase();
  if (m.includes('haiku')) {
    return computeUsdWithPricing(HAIKU_3_5_USD_PER_MILLION, u);
  }
  return computeUsdWithPricing(SONNET_4_6_USD_PER_MILLION, u);
}

export function usageFromBetaMessageUsage(
  raw: {
    input_tokens: number;
    output_tokens: number;
    cache_creation_input_tokens: number | null;
    cache_read_input_tokens: number | null;
  },
): TokenUsageInput {
  return {
    input_tokens: raw.input_tokens,
    output_tokens: raw.output_tokens,
    cache_creation_input_tokens: raw.cache_creation_input_tokens ?? 0,
    cache_read_input_tokens: raw.cache_read_input_tokens ?? 0,
  };
}

export function usdToCents(usd: number): number {
  return Math.max(0, Math.round(usd * 100));
}
