// Passthrough resolver for the onSubmissionUnlocked subscription (NONE data source).
// The payload is the unlockSubmission mutation result for the subscribed id.
export function request() {
  return {};
}
export function response(ctx) {
  return ctx.result;
}
