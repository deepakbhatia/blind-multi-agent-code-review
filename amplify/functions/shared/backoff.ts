/**
 * Exponential backoff delay in ms for a 1-based attempt number:
 * 1s, 2s, 4s, ... capped at 32s (Requirement 11.1).
 */
export function exponentialBackoffMs(attempt: number): number {
  return Math.min(1000 * Math.pow(2, attempt - 1), 32000);
}
