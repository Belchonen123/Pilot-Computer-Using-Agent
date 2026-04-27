import { config } from 'dotenv';
import Anthropic from '@anthropic-ai/sdk';

import { log } from '../logger';

config();

let client: Anthropic | null = null;

function getApiKeyOrThrow(): string {
  const raw = process.env.ANTHROPIC_API_KEY;
  const key = raw?.trim() ?? '';
  if (key.length === 0) {
    const message =
      'ANTHROPIC_API_KEY is missing. Set it in .env (see .env.example) or the environment.';
    log.scope('anthropic').error('client init: API key is missing');
    throw new Error(message);
  }
  return key;
}

/**
 * Singleton SDK client. Loads `ANTHROPIC_API_KEY` from the environment (dotenv is applied in this module).
 * @throws {Error} If the key is missing or empty.
 */
export function getAnthropicClient(): Anthropic {
  const apiKey = getApiKeyOrThrow();
  if (!client) {
    client = new Anthropic({ apiKey });
    log.scope('anthropic').info('Anthropic client initialised (API key present, not logged)');
  }
  return client;
}
