/**
 * Result of the "Test API connection" flow (main ↔ renderer via IPC).
 */
export type ApiPingErrorCode =
  | 'missing_key'
  | 'invalid_key'
  | 'rate_limit'
  | 'network'
  | 'unknown';

export type ApiPingResult =
  | { ok: true; text: string }
  | { ok: false; code: ApiPingErrorCode; message: string };
