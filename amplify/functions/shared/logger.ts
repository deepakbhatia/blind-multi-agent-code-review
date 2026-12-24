/**
 * Emit a structured JSON error log entry to CloudWatch (Requirement 11.6).
 * Callers should include requestId, errorType and errorMessage in `context`.
 */
export function logError(context: Record<string, unknown>): void {
  console.error(
    JSON.stringify({ level: 'ERROR', timestamp: new Date().toISOString(), ...context }),
  );
}
