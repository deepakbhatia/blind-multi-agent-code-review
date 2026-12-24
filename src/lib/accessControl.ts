/**
 * Pure access predicates. These MIRROR the deployed AppSync resolvers and must
 * stay in sync with them (the resolvers are the source of truth):
 *   - canUnlock            <-> amplify/data/unlockSubmissionCheckOwnership.js
 *                              (ownership) + amplify/data/unlockSubmission.js
 *                              (condition: unlocked = false AND status = READY_TO_UNLOCK)
 *   - canReadAgentReview   <-> amplify/data/revealCheck.js
 *                              (unlocked === true AND owner / team member / observer)
 *
 * Caller identity: the resolvers match on Cognito `sub`, `username`, and (reveal
 * only) the composite `sub::username`. Callers pass whichever ids they have;
 * use {@link callerIdsFromIdentity} to build the list the way each resolver does.
 */
export interface CallerIdentity {
  sub?: string | null;
  username?: string | null;
}

/**
 * Candidate caller ids, in the same way the resolvers build them.
 * `includeComposite` adds `sub::username` (revealCheck.js does; the unlock
 * ownership check does not).
 */
export function callerIdsFromIdentity(
  identity: CallerIdentity | null | undefined,
  includeComposite = false,
): string[] {
  const ids: string[] = [];
  if (!identity) return ids;
  if (identity.sub) ids.push(identity.sub);
  if (identity.username) ids.push(identity.username);
  if (includeComposite && identity.sub && identity.username) {
    ids.push(`${identity.sub}::${identity.username}`);
  }
  return ids;
}

export interface UnlockableSubmission {
  ownerId: string;
  status?: string | null;
  unlocked?: boolean | null;
}

/**
 * True only when a caller id equals the owner AND status is READY_TO_UNLOCK AND
 * unlocked === false (the DynamoDB condition `unlocked = :false` fails when the
 * attribute is absent, so `undefined` is denied too).
 */
export function canUnlock(
  callerId: string | null | undefined | ReadonlyArray<string | null | undefined>,
  submission: UnlockableSubmission,
): boolean {
  const ids = (Array.isArray(callerId) ? callerId : [callerId]) as ReadonlyArray<string | null | undefined>;
  return (
    !!submission.ownerId &&
    ids.some((id) => !!id && id === submission.ownerId) &&
    submission.status === 'READY_TO_UNLOCK' &&
    submission.unlocked === false
  );
}

export interface ReadableSubmission {
  ownerId: string;
  unlocked?: boolean | null | undefined;
  teamMemberIds?: ReadonlyArray<string | null> | null;
  observerIds?: ReadonlyArray<string | null> | null;
}

export type ReviewCaller =
  | { kind: 'human'; ids: ReadonlyArray<string | null | undefined> }
  | { kind: 'agent'; role: string; isMeta?: boolean };

/**
 * Mirrors the server-side gate for AgentReview reads.
 * Humans: only after unlock, and only owner / team members / observers.
 * Agents: a specialist reads only its own role's review at any time; the meta
 * agent may read all reviews (it runs after unlock).
 */
export function canReadAgentReview(
  caller: ReviewCaller | null | undefined,
  submission: ReadableSubmission,
  agentRole: string,
): boolean {
  if (!caller) return false;
  if (caller.kind === 'agent') {
    return caller.isMeta ? submission.unlocked === true : caller.role === agentRole;
  }
  if (submission.unlocked !== true) return false;
  const members = [
    submission.ownerId,
    ...(submission.teamMemberIds ?? []),
    ...(submission.observerIds ?? []),
  ].filter((x): x is string => !!x);
  return caller.ids.some((id) => !!id && members.includes(id));
}
