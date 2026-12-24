import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  computeProgress,
  deriveMapStatus,
  isConflictError,
  isInProgress,
  isOwnerOf,
  mergeSubmission,
  normalizeReview,
  parseAnnotations,
  unlockErrorMessage,
  UNLOCK_CONFLICT_MESSAGE,
} from './reviewState';

describe('parseAnnotations', () => {
  it('parses a JSON string', () => {
    expect(parseAnnotations('[{"line":3,"message":"x"}]')).toEqual([{ line: 3, message: 'x' }]);
  });
  it('parses double-encoded JSON', () => {
    expect(parseAnnotations(JSON.stringify(JSON.stringify([{ line: 1 }])))).toEqual([{ line: 1 }]);
  });
  it('passes arrays through and tolerates garbage', () => {
    expect(parseAnnotations([{ line: 2 }])).toEqual([{ line: 2 }]);
    expect(parseAnnotations('not json')).toEqual([]);
    expect(parseAnnotations(null)).toEqual([]);
    expect(parseAnnotations('{"a":1}')).toEqual([]);
  });
  it('normalizeReview converts annotations', () => {
    expect(normalizeReview({ id: '1', annotations: '[{"line":1}]' }).annotations).toEqual([{ line: 1 }]);
  });
});

describe('computeProgress', () => {
  it('defaults and clamps', () => {
    expect(computeProgress(null)).toEqual({ completed: 0, total: 3 });
    expect(computeProgress({ completedAgentCount: 2, agentCount: 3 })).toEqual({ completed: 2, total: 3 });
  });
  it('completed is always within [0, total]', () => {
    fc.assert(
      fc.property(fc.integer({ min: -5, max: 10 }), fc.integer({ min: 1, max: 6 }), (c, t) => {
        const p = computeProgress({ completedAgentCount: c, agentCount: t });
        return p.completed >= 0 && p.completed <= p.total && p.total === t;
      }),
    );
  });
});

describe('status helpers', () => {
  it('isInProgress', () => {
    expect(isInProgress('PENDING')).toBe(true);
    expect(isInProgress('IN_REVIEW')).toBe(true);
    expect(isInProgress('READY_TO_UNLOCK')).toBe(false);
    expect(isInProgress('UNLOCKED')).toBe(false);
  });
  it('deriveMapStatus', () => {
    expect(deriveMapStatus(null, false, false)).toBe('idle');
    expect(deriveMapStatus(null, true, false)).toBe('pending');
    expect(deriveMapStatus(null, true, true)).toBe('timeout');
    expect(deriveMapStatus({ id: 'm', submissionId: 's', status: 'COMPLETE', lineAnnotations: [] }, true, true)).toBe('complete');
    expect(deriveMapStatus({ id: 'm', submissionId: 's', status: 'FAILED', lineAnnotations: [] }, true, false)).toBe('failed');
  });
  it('isOwnerOf', () => {
    expect(isOwnerOf({ ownerId: 'a' }, 'a')).toBe(true);
    expect(isOwnerOf({ ownerId: 'a' }, 'b')).toBe(false);
    expect(isOwnerOf(null, 'a')).toBe(false);
    expect(isOwnerOf({ ownerId: 'a' }, null)).toBe(false);
  });
  it('mergeSubmission never regresses an unlocked submission', () => {
    const prev = { id: 's', ownerId: 'o', unlocked: true, status: 'UNLOCKED' as const };
    const next = { id: 's', ownerId: 'o', unlocked: false, status: 'IN_REVIEW' as const };
    expect(mergeSubmission(prev, next)).toMatchObject({ unlocked: true, status: 'UNLOCKED' });
  });
});

describe('unlock errors', () => {
  it('detects ConflictError by errorType and by message', () => {
    expect(isConflictError({ errors: [{ errorType: 'ConflictError', message: 'x' }] })).toBe(true);
    expect(isConflictError(new Error('Submission was already unlocked. Please refresh.'))).toBe(true);
    expect(isConflictError(new Error('boom'))).toBe(false);
  });
  it('maps conflict to a refresh message', () => {
    expect(unlockErrorMessage({ errors: [{ errorType: 'ConflictError' }] })).toBe(UNLOCK_CONFLICT_MESSAGE);
    expect(unlockErrorMessage(new Error('boom'))).toBe('boom');
  });
});
