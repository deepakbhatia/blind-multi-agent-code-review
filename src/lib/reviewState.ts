/** Pure helpers for review page state (unit-testable, no React / Amplify imports). */

export type SubmissionStatus = 'PENDING' | 'IN_REVIEW' | 'READY_TO_UNLOCK' | 'UNLOCKED';
export type AgentRole = 'SECURITY' | 'PERFORMANCE' | 'READABILITY';
export type MapStatus = 'idle' | 'pending' | 'complete' | 'failed' | 'timeout';

export interface SubmissionView {
  id: string;
  ownerId: string;
  status?: SubmissionStatus | null;
  unlocked?: boolean | null;
  codeText?: string | null;
  s3Key?: string | null;
  language?: string | null;
  agentCount?: number | null;
  completedAgentCount?: number | null;
  teamMemberIds?: (string | null)[] | null;
  observerIds?: (string | null)[] | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface LineAnnotation {
  line: number;
  [key: string]: unknown;
}

export interface ReviewView {
  id: string;
  submissionId: string;
  agentRole?: AgentRole | null;
  status?: string | null;
  verdict?: string | null;
  score?: number | null;
  /** Always an array after normalizeReview. */
  annotations: LineAnnotation[];
}

export interface DisagreementMapView {
  id: string;
  submissionId: string;
  status?: 'PENDING' | 'COMPLETE' | 'FAILED' | null;
  /** Always an array after normalizeMap. */
  lineAnnotations: unknown[];
}

/** Parse a value that may be a JSON string (possibly double encoded) into an array. */
export function parseJsonArray(value: unknown): unknown[] {
  let v = value;
  for (let i = 0; i < 2 && typeof v === 'string'; i++) {
    try {
      v = JSON.parse(v);
    } catch {
      return [];
    }
  }
  return Array.isArray(v) ? v : [];
}

export function parseAnnotations(value: unknown): LineAnnotation[] {
  return parseJsonArray(value).filter(
    (a): a is LineAnnotation => typeof a === 'object' && a !== null,
  );
}

export function normalizeReview(raw: Record<string, any>): ReviewView {
  return { ...(raw as any), annotations: parseAnnotations(raw.annotations) };
}

export function normalizeReviews(raw: unknown): ReviewView[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((r) => r != null).map((r) => normalizeReview(r));
}

export function normalizeMap(raw: Record<string, any> | null | undefined): DisagreementMapView | null {
  if (!raw) return null;
  return { ...(raw as any), lineAnnotations: parseJsonArray(raw.lineAnnotations) };
}

export function computeProgress(
  submission: Pick<SubmissionView, 'completedAgentCount' | 'agentCount'> | null | undefined,
): { completed: number; total: number } {
  const total = submission?.agentCount ?? 3;
  const completed = Math.max(0, Math.min(submission?.completedAgentCount ?? 0, total));
  return { completed, total };
}

/** True while the submission's progress can still change (polling should continue). */
export function isInProgress(status: SubmissionStatus | null | undefined): boolean {
  return status === 'PENDING' || status === 'IN_REVIEW' || status == null;
}

export function isMapTerminal(map: DisagreementMapView | null | undefined): boolean {
  return map?.status === 'COMPLETE' || map?.status === 'FAILED';
}

export function deriveMapStatus(
  map: DisagreementMapView | null | undefined,
  unlocked: boolean,
  timedOut: boolean,
): MapStatus {
  if (map?.status === 'COMPLETE') return 'complete';
  if (map?.status === 'FAILED') return 'failed';
  if (!unlocked) return 'idle';
  return timedOut ? 'timeout' : 'pending';
}

export function isOwnerOf(
  submission: Pick<SubmissionView, 'ownerId'> | null | undefined,
  userId: string | null | undefined,
): boolean {
  return !!submission && !!userId && submission.ownerId === userId;
}

export const UNLOCK_CONFLICT_MESSAGE =
  'This submission was already unlocked or is not ready to unlock. Please refresh the page.';

export function isConflictError(err: unknown): boolean {
  const e = err as any;
  const errors: any[] = Array.isArray(e?.errors) ? e.errors : [];
  if (errors.some((x) => x?.errorType === 'ConflictError')) return true;
  return /ConflictError|already unlocked/i.test(String(e?.message ?? ''));
}

export function unlockErrorMessage(err: unknown): string {
  if (isConflictError(err)) return UNLOCK_CONFLICT_MESSAGE;
  const e = err as any;
  return e?.errors?.[0]?.message ?? e?.message ?? 'Failed to unlock the submission.';
}

/** Merge a (possibly partial) submission update, never regressing a terminal state. */
export function mergeSubmission(
  prev: SubmissionView | null,
  next: SubmissionView,
): SubmissionView {
  if (!prev || prev.id !== next.id) return next;
  const merged = { ...prev, ...stripNullish(next) };
  if (prev.unlocked) {
    merged.unlocked = true;
    merged.status = 'UNLOCKED';
  }
  return merged;
}

function stripNullish<T extends object>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null)) as Partial<T>;
}
