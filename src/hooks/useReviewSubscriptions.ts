import { useEffect, useRef, useState } from 'react';
import { client } from '../lib/client';
import { isInProgress, isMapTerminal, mergeSubmission, type SubmissionView } from '../lib/reviewState';
import { fetchRevealedMap, fetchSubmission, type SubmissionQueryState } from './useSubmissionQuery';

export const SUBMISSION_POLL_MS = 3000;
export const SEALED_POLL_MS = 5000;
export const MAP_POLL_MS = 2000;
export const MAP_TIMEOUT_MS = 90_000;

type Query = Pick<
  SubmissionQueryState,
  'submission' | 'disagreementMap' | 'setSubmission' | 'setDisagreementMap' | 'revealReviews'
>;

/**
 * Real-time updates for one submission:
 *  1. Progress: generated Submission.onUpdate subscription plus a 3 s polling
 *     fallback while status is PENDING / IN_REVIEW (agent Lambdas write with
 *     IAM, so AppSync may not deliver those events to a user-pool subscriber).
 *  2. Unlock: onSubmissionUnlocked(id) -> fetch revealed reviews once and set
 *     them in a single state update.
 *  3. Disagreement map: polled every 2 s after unlock until COMPLETE / FAILED,
 *     timing out after 90 s.
 * All subscriptions and timers are cleaned up on unmount and id change.
 */
export function useReviewSubscriptions(
  submissionId: string | undefined,
  q: Query,
): { mapTimedOut: boolean } {
  const { submission, disagreementMap, setSubmission, setDisagreementMap, revealReviews } = q;
  const [mapTimedOut, setMapTimedOut] = useState(false);

  // Keep latest callbacks without re-subscribing.
  const reveal = useRef(revealReviews);
  reveal.current = revealReviews;

  const status = submission?.status;
  const unlocked = !!submission?.unlocked;
  const loadedId = submission?.id;
  const inProgress = loadedId === submissionId && !unlocked && isInProgress(status);
  // Keep polling while sealed, including READY_TO_UNLOCK: a viewer whose unlock subscription
  // is not yet established (or dropped) must still see the reveal without a reload.
  const sealed = loadedId === submissionId && !unlocked;
  const pollMs = inProgress ? SUBMISSION_POLL_MS : SEALED_POLL_MS;
  const mapDone = isMapTerminal(disagreementMap);

  // 1a. Submission progress subscription (best effort).
  useEffect(() => {
    if (!submissionId) return;
    let sub: { unsubscribe: () => void } | undefined;
    try {
      sub = (client.models.Submission as any)
        .onUpdate({ filter: { id: { eq: submissionId } } })
        .subscribe({
          next: (data: SubmissionView) => {
            if (!data || data.id !== submissionId) return;
            setSubmission((prev) => mergeSubmission(prev, data));
            if (data.unlocked) void reveal.current();
          },
          error: () => {
            /* polling fallback covers failures */
          },
        });
    } catch {
      /* ignore: polling fallback */
    }
    return () => sub?.unsubscribe();
  }, [submissionId, setSubmission]);

  // 1b. Polling fallback while sealed (faster while agents are still running).
  useEffect(() => {
    if (!submissionId || !sealed) return;
    let stopped = false;
    const tick = async () => {
      try {
        const s = await fetchSubmission(submissionId);
        if (stopped || !s) return;
        setSubmission((prev) => mergeSubmission(prev, s));
      } catch {
        /* transient; try again next tick */
      }
    };
    const timer = setInterval(tick, pollMs);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [submissionId, sealed, pollMs, setSubmission]);

  // 2. Unlock event subscription.
  useEffect(() => {
    if (!submissionId) return;
    let sub: { unsubscribe: () => void } | undefined;
    try {
      sub = (client.subscriptions as any).onSubmissionUnlocked({ id: submissionId }).subscribe({
        next: (data: SubmissionView | null) => {
          if (data && data.id === submissionId) {
            setSubmission((prev) => mergeSubmission(prev, { ...data, unlocked: true, status: 'UNLOCKED' }));
          } else {
            setSubmission((prev) => (prev ? { ...prev, unlocked: true, status: 'UNLOCKED' } : prev));
          }
          void reveal.current();
        },
        error: () => {
          /* the progress poll / refetch catches up on unlock */
        },
      });
    } catch {
      /* ignore */
    }
    return () => sub?.unsubscribe();
  }, [submissionId, setSubmission]);

  // Catch-up: if we learn of the unlock through polling or refetch, reveal reviews.
  useEffect(() => {
    if (submissionId && loadedId === submissionId && unlocked) void reveal.current();
  }, [submissionId, loadedId, unlocked]);

  // 3. Disagreement map polling after unlock.
  const shouldPollMap = !!submissionId && loadedId === submissionId && unlocked && !mapDone;
  useEffect(() => {
    setMapTimedOut(false);
  }, [submissionId]);

  useEffect(() => {
    if (!shouldPollMap || !submissionId) return;
    let stopped = false;
    let inFlight = false;
    const started = Date.now();
    const finish = (timedOut: boolean) => {
      stopped = true;
      clearInterval(timer);
      if (timedOut) setMapTimedOut(true);
    };
    const tick = async () => {
      if (stopped || inFlight) return;
      if (Date.now() - started >= MAP_TIMEOUT_MS) return finish(true);
      inFlight = true;
      try {
        const m = await fetchRevealedMap(submissionId);
        if (stopped) return;
        if (m) {
          setDisagreementMap(m);
          if (isMapTerminal(m)) return finish(false);
        }
      } catch {
        /* transient */
      } finally {
        inFlight = false;
      }
      if (!stopped && Date.now() - started >= MAP_TIMEOUT_MS) finish(true);
    };
    const timer = setInterval(tick, MAP_POLL_MS);
    void tick();
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [shouldPollMap, submissionId, setDisagreementMap]);

  return { mapTimedOut };
}
