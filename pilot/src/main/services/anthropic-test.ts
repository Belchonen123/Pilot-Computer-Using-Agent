import {
  APIConnectionError,
  APIConnectionTimeoutError,
  AuthenticationError,
  RateLimitError,
} from '@anthropic-ai/sdk';
import type { Message } from '@anthropic-ai/sdk/resources/messages';

import { log, sanitizeForLog } from '../logger';
import type { ApiPingResult } from '../../shared/anthropic-ping';
import { getAnthropicClient } from './anthropic';

const PING_MODEL = 'claude-sonnet-4-6';
const PING_PROMPT = 'Reply with the word "connected"';

function extractTextFromMessage(message: Message): string {
  const parts: string[] = [];
  for (const block of message.content) {
    if (block.type === 'text') {
      parts.push(block.text);
    }
  }
  return parts.join('');
}

function classifyError(
  err: unknown,
): Extract<ApiPingResult, { ok: false }> {
  if (err instanceof AuthenticationError) {
    return {
      ok: false,
      code: 'invalid_key',
      message:
        'The API key was rejected. Check that it is valid and not expired.',
    };
  }
  if (err instanceof RateLimitError) {
    return {
      ok: false,
      code: 'rate_limit',
      message:
        'Rate limited by Anthropic. Please wait a few minutes and try again.',
    };
  }
  if (
    err instanceof APIConnectionError ||
    err instanceof APIConnectionTimeoutError
  ) {
    return {
      ok: false,
      code: 'network',
      message:
        'Network error: could not reach Anthropic. Check your connection, firewall, or VPN.',
    };
  }
  const msg = err instanceof Error ? err.message : String(err);
  return {
    ok: false,
    code: 'unknown',
    message: `Unexpected error: ${msg}`,
  };
}

/**
 * Single-round-trip check against Claude Sonnet 4.6. Does not log the API key.
 * Logs request model and response text (sanitized) to the file logger.
 */
export async function runAnthropicConnectionPing(): Promise<ApiPingResult> {
  let client: ReturnType<typeof getAnthropicClient>;
  try {
    client = getAnthropicClient();
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    log
      .scope('anthropic')
      .error('API ping: cannot build client: %s', sanitizeForLog(message));
    return {
      ok: false,
      code: 'missing_key',
      message,
    };
  }

  log
    .scope('anthropic')
    .info(
      'API ping: sending request to model=%s (user prompt: %s)',
      PING_MODEL,
      PING_PROMPT,
    );
  try {
    const message = await client.messages.create({
      model: PING_MODEL,
      max_tokens: 64,
      messages: [
        { role: 'user', content: PING_PROMPT },
      ],
    });
    const text = extractTextFromMessage(message).trim();
    const usage = message.usage
      ? `input=${String(message.usage.input_tokens)} output=${String(message.usage.output_tokens)}`
      : 'usage=unknown';
    log
      .scope('anthropic')
      .info('API ping: response id=%s %s; text=%s', message.id, usage, sanitizeForLog(text));
    return { ok: true, text };
  } catch (err) {
    const result = classifyError(err);
    log
      .scope('anthropic')
      .error(
        'API ping failed: code=%s message=%s',
        result.code,
        sanitizeForLog(result.message),
      );
    if (err instanceof Error && err.stack) {
      log.scope('anthropic').debug('API ping: stack: %s', err.stack);
    }
    return result;
  }
}
