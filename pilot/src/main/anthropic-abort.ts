/**
 * Long-lived `AbortController` for Anthropic / HTTP requests from the main process.
 * Call `getAnthropicRequestSignal()` when starting a `fetch` or SDK call; the kill switch
 * calls `abortAllAnthropicRequests()` to cancel the in-flight work and allocate a new scope.
 *
 * Never log API keys or raw response bodies; use `sanitizeForLog` from `./logger` if needed.
 */
let anthropicRequestController = new AbortController();

export function getAnthropicRequestSignal(): AbortSignal {
  return anthropicRequestController.signal;
}

export function abortAllAnthropicRequests(): void {
  anthropicRequestController.abort();
  anthropicRequestController = new AbortController();
}
