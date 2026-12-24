import { useCallback, useEffect, useRef, useState } from 'react';
import { client } from '../lib/client';
import {
  normalizeMap,
  normalizeReviews,
  type DisagreementMapView,
  type ReviewView,
  type SubmissionView,
} from '../lib/reviewState';

/** Errors from the generated client come back in `errors`, not thrown. */
function firstError(res: { errors?: readonly { message: string }[] | null }): Error | null {
  return res.errors && res.errors.length > 0 ? new Error(res.errors[0].message) : null;
}

export async function fetchSubmission(id: string): Promise<SubmissionView | null> {
  const res = await (client.models.Submission as any).get({ id });
  const err = firstError(res);
  if (err) throw err;
  return (res.data as SubmissionView | null) ?? null;
}

export async function fetchRevealedReviews(submissionId: string): Promise<ReviewView[]> {
  const res = await (client.queries as any).getRevealedReviews({ submissionId });
  const err = firstError(res);
  if (err) throw err;
  return normalizeReviews(res.data);
}

export async function fetchRevealedMap(submissionId: string): Promise<DisagreementMapView | null> {
  const res = await (client.queries as any).getRevealedDisagreementMap({ submissionId });
  const err = firstError(res);
  if (err) throw err;
  return normalizeMap(res.data);
}

export interface SubmissionQueryState {
  submission: SubmissionView | null;
  reviews: ReviewView[];
  disagreementMap: DisagreementMapView | null;
  loading: boolean;
  error: Error | null;
  refetch: () => Promise<void>;
  setSubmission: React.Dispatch<React.SetStateAction<SubmissionView | null>>;
  setDisagreementMap: React.Dispatch<React.SetStateAction<DisagreementMapView | null>>;
  /**
   * Fetch revealed reviews once and set them all in a single state update
   * (simultaneous reveal, Req 4.4 / 4.6). Idempotent per submission id once
   * a non-empty result has been applied.
   */
  revealReviews: () => Promise<void>;
}

/**
 * Initial load of a Submission. When it is already unlocked on mount
 * (post-unlock reconnect, Req 7.3) the revealed reviews and disagreement map
 * are fetched immediately.
 */
export function useSubmissionQuery(submissionId: string | undefined): SubmissionQueryState {
  const [submission, setSubmission] = useState<SubmissionView | null>(null);
  const [reviews, setReviews] = useState<ReviewView[]>([]);
  const [disagreementMap, setDisagreementMap] = useState<DisagreementMapView | null>(null);
  const [loading, setLoading] = useState<boolean>(!!submissionId);
  const [error, setError] = useState<Error | null>(null);

  const currentId = useRef<string | undefined>(submissionId);
  const revealed = useRef(false);
  const inFlight = useRef<Promise<void> | null>(null);
  currentId.current = submissionId;

  const revealReviews = useCallback(async () => {
    const id = currentId.current;
    if (!id || revealed.current) return;
    if (inFlight.current) return inFlight.current;
    const p = (async () => {
      try {
        const list = await fetchRevealedReviews(id);
        if (currentId.current !== id) return;
        if (list.length > 0) {
          revealed.current = true;
          setReviews(list); // single update: all reviews appear together
        }
      } catch (e) {
        if (currentId.current === id) setError(e as Error);
      } finally {
        inFlight.current = null;
      }
    })();
    inFlight.current = p;
    return p;
  }, []);

  const load = useCallback(async () => {
    const id = currentId.current;
    if (!id) return;
    try {
      const sub = await fetchSubmission(id);
      if (currentId.current !== id) return;
      if (!sub) {
        setSubmission(null);
        setError(new Error('Submission not found'));
        return;
      }
      if (sub.unlocked) {
        const [list, map] = await Promise.all([
          revealed.current ? Promise.resolve(null) : fetchRevealedReviews(id),
          fetchRevealedMap(id),
        ]);
        if (currentId.current !== id) return;
        // One batched update for submission + reviews + map.
        setSubmission((prev) => (prev && prev.id === sub.id && prev.unlocked ? { ...prev, ...sub } : sub));
        if (list && list.length > 0) {
          revealed.current = true;
          setReviews(list);
        }
        setDisagreementMap((prev) => map ?? prev);
      } else {
        setSubmission(sub);
      }
      setError(null);
    } catch (e) {
      if (currentId.current === id) setError(e as Error);
    }
  }, []);

  useEffect(() => {
    revealed.current = false;
    inFlight.current = null;
    setSubmission(null);
    setReviews([]);
    setDisagreementMap(null);
    setError(null);
    if (!submissionId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    let cancelled = false;
    load().finally(() => {
      if (!cancelled) setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [submissionId, load]);

  return {
    submission,
    reviews,
    disagreementMap,
    loading,
    error,
    refetch: load,
    setSubmission,
    setDisagreementMap,
    revealReviews,
  };
}
