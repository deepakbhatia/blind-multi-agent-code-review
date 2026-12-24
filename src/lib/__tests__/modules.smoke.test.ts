import { describe, expect, it } from 'vitest';
import { validateSubmissionInput, MAX_TEXT_CHARS, MAX_FILE_BYTES, ALLOWED_EXTENSIONS, detectLanguage } from '@/lib/validation';
import { canUnlock, canReadAgentReview } from '@/lib/accessControl';
import { computeDisagreementMap } from '@/lib/disagreementCalculator';
import { exponentialBackoffMs } from '../../../amplify/functions/shared/backoff';
import { parseBedrockResponse } from '@amplify/functions/shared/agentReviewParser';
import { nextProgress } from '../../../amplify/functions/shared/progress';
import { buildAgentPayload } from '../../../amplify/functions/shared/agentPayload';
import { computeProgress } from '@/lib/reviewState';
import { highlightIntensity } from '@/lib/highlight';
import { statusLabel } from '@/lib/sessionFormat';

describe('module smoke imports', () => {
  it('validation', () => {
    expect(validateSubmissionInput({ kind: 'text', text: 'x'.repeat(MAX_TEXT_CHARS) }).ok).toBe(true);
    expect(MAX_FILE_BYTES).toBe(1_048_576);
    expect(ALLOWED_EXTENSIONS).toContain('.ts');
    expect(detectLanguage('a.py')).toBe('python');
  });
  it('accessControl', () => {
    expect(canUnlock('u', { ownerId: 'u', status: 'READY_TO_UNLOCK', unlocked: false })).toBe(true);
    expect(canReadAgentReview({ kind: 'human', ids: ['u'] }, { ownerId: 'u', unlocked: false }, 'SECURITY')).toBe(false);
  });
  it('disagreementCalculator', () => {
    expect(computeDisagreementMap([])).toEqual([]);
  });
  it('backoff', () => {
    expect(exponentialBackoffMs(1)).toBe(1000);
  });
  it('agentReviewParser round-trips', () => {
    const x = { verdict: 'APPROVE' as const, score: 90, annotations: [{ lineNumber: 1, severity: 'INFO' as const, comment: 'ok' }] };
    expect(parseBedrockResponse(JSON.stringify(x))).toEqual(x);
    expect(parseBedrockResponse(x)).toEqual(x);
    const converse = { output: { message: { content: [{ toolUse: { input: x } }] } } };
    expect(parseBedrockResponse(converse)).toEqual(x);
    expect(parseBedrockResponse(JSON.stringify(converse))).toEqual(x);
  });
  it('progress', () => {
    expect(nextProgress(2, 3).status).toBe('READY_TO_UNLOCK');
  });
  it('agentPayload', () => {
    expect(Object.keys(buildAgentPayload({ id: 's' }, 'c', 'SECURITY')).sort()).toEqual(['agentRole', 'codeContent', 'submissionId']);
  });
  it('reviewState / highlight / sessionFormat', () => {
    expect(typeof computeProgress).toBe('function');
    expect(highlightIntensity(0)).toBe(0);
    expect(statusLabel('PENDING')).toBeTruthy();
  });
});
