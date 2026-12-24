import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import {
  canReadAgentReview,
  callerIdsFromIdentity,
  type ReadableSubmission,
  type ReviewCaller,
} from '../accessControl';

// Feature: blind-multi-agent-code-review, Property 1: Pre-Unlock Read Denial
// **Validates: Requirements 2.3, 6.7**

const idArb = fc.string({ minLength: 1, maxLength: 12 });
const statusArb = fc.constantFrom(
  'PENDING',
  'REVIEWING',
  'READY_TO_UNLOCK',
  'UNLOCKED',
  'FAILED',
);
const roleArb = fc.constantFrom('SECURITY', 'PERFORMANCE', 'MAINTAINABILITY', 'META', 'OTHER');
const relationArb = fc.constantFrom('owner', 'team', 'observer', 'all', 'unrelated');

interface Scenario {
  caller: ReviewCaller;
  submission: ReadableSubmission & { status: string };
  agentRole: string;
}

// Identity (sub/username) plus a relation that decides where the caller's ids are placed.
const scenarioArb = (unlocked: boolean, privilegedOnly: boolean) =>
  fc
    .record({
      sub: idArb,
      username: idArb,
      otherOwner: idArb,
      others: fc.array(idArb, { maxLength: 4 }),
      relation: privilegedOnly ? fc.constantFrom('owner', 'team', 'observer', 'all') : relationArb,
      idForm: fc.constantFrom('sub', 'username', 'composite'),
      status: statusArb,
      agentRole: roleArb,
      unlockedValue: fc.constantFrom(false, null, undefined),
      groups: fc.array(fc.constantFrom('admins', 'reviewers', 'owners'), { maxLength: 3 }),
    })
    .map((r): Scenario => {
      const ids = callerIdsFromIdentity({ sub: r.sub, username: r.username }, true);
      const myId =
        r.idForm === 'sub' ? r.sub : r.idForm === 'username' ? r.username : `${r.sub}::${r.username}`;
      const isOwner = r.relation === 'owner' || r.relation === 'all';
      const isTeam = r.relation === 'team' || r.relation === 'all';
      const isObs = r.relation === 'observer' || r.relation === 'all';
      // Make sure unrelated ids cannot collide with the caller's ids.
      const filler = r.others.map((o) => `x_${o}`);
      const ownerId = isOwner ? myId : `o_${r.otherOwner}`;
      return {
        caller: { kind: 'human', ids: r.idForm === 'composite' && privilegedOnly ? ids : ids },
        submission: {
          ownerId,
          status: r.status,
          unlocked: unlocked ? true : r.unlockedValue,
          teamMemberIds: isTeam ? [...filler, myId] : filler,
          observerIds: isObs ? [...filler, myId] : filler,
        },
        agentRole: r.agentRole,
      };
    });

describe('Property 1: Pre-Unlock Read Denial', () => {
  it('denies every human caller when unlocked is not true', () => {
    fc.assert(
      fc.property(scenarioArb(false, false), ({ caller, submission, agentRole }) => {
        expect(canReadAgentReview(caller, submission, agentRole)).toBe(false);
      }),
      { numRuns: 200 },
    );
  });

  it('denies a caller who is owner, team member and observer at once', () => {
    fc.assert(
      fc.property(scenarioArb(false, true), ({ caller, submission, agentRole }) => {
        expect(canReadAgentReview(caller, submission, agentRole)).toBe(false);
      }),
      { numRuns: 200 },
    );
  });

  it('sanity: the same privileged callers are allowed once unlocked = true', () => {
    fc.assert(
      fc.property(scenarioArb(true, true), ({ caller, submission, agentRole }) => {
        expect(canReadAgentReview(caller, submission, agentRole)).toBe(true);
      }),
      { numRuns: 100 },
    );
  });
});
