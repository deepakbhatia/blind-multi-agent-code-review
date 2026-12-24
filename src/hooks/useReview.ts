import { useCallback, useEffect, useMemo, useState } from 'react';
import { getCurrentUser } from 'aws-amplify/auth';
import { client } from '../lib/client';
import {
  computeProgress,
  deriveMapStatus,
  isOwnerOf,
  mergeSubmission,
  unlockErrorMessage,
  type DisagreementMapView,
  type MapStatus,
  type ReviewView,
  type SubmissionView,
} from '../lib/reviewState';
import { useReviewSubscriptions } from './useReviewSubscriptions';
import { useSubmissionQuery } from './useSubmissionQuery';

export interface UseReviewResult {
  submission: SubmissionView | null;
  reviews: ReviewView[];
  disagreementMap: DisagreementMapView | null;
  mapStatus: MapStatus;
  isOwner: boolean;
  progress: { completed: number; total: number };
  unlock: () => Promise<void>;
  unlocking: boolean;
  unlockError: string | null;
  loading: boolean;
  error: Error | null;
  refetch: () => Promise<void>;
}

/** Single hook for ReviewPage: initial load, live updates, unlock action. */
export function useReview(submissionId: string | undefined): UseReviewResult {
  const q = useSubmissionQuery(submissionId);
  const { mapTimedOut } = useReviewSubscriptions(submissionId, q);
  const { submission, setSubmission, revealReviews, refetch } = q;

  const [userId, setUserId] = useState<string | null>(null);
  const [unlocking, setUnlocking] = useState(false);
  const [unlockError, setUnlockError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    getCurrentUser()
      .then((u) => !cancelled && setUserId(u.userId))
      .catch(() => !cancelled && setUserId(null));
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    setUnlockError(null);
    setUnlocking(false);
  }, [submissionId]);

  const unlock = useCallback(async () => {
    if (!submissionId) return;
    setUnlocking(true);
    setUnlockError(null);
    try {
      const res = await (client.mutations as any).unlockSubmission({ id: submissionId });
      if (res.errors && res.errors.length > 0) {
        throw Object.assign(new Error(res.errors[0].message), { errors: res.errors });
      }
      if (res.data) {
        setSubmission((prev) =>
          mergeSubmission(prev, { ...(res.data as SubmissionView), unlocked: true, status: 'UNLOCKED' }),
        );
      } else {
        setSubmission((prev) => (prev ? { ...prev, unlocked: true, status: 'UNLOCKED' } : prev));
      }
      // Do not rely only on the subscription: reveal and refetch directly.
      await revealReviews();
      await refetch();
    } catch (e) {
      setUnlockError(unlockErrorMessage(e));
    } finally {
      setUnlocking(false);
    }
  }, [submissionId, setSubmission, revealReviews, refetch]);

  const unlocked = !!submission?.unlocked;
  const mapStatus = deriveMapStatus(q.disagreementMap, unlocked, mapTimedOut);
  const progress = useMemo(() => computeProgress(submission), [submission]);

  return {
    submission,
    reviews: q.reviews,
    disagreementMap: q.disagreementMap,
    mapStatus,
    isOwner: isOwnerOf(submission, userId),
    progress,
    unlock,
    unlocking,
    unlockError,
    loading: q.loading,
    error: q.error,
    refetch,
  };
}
