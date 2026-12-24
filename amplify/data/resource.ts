import { type ClientSchema, a, defineData } from '@aws-amplify/backend';
import {
  dispatcherFunction,
  securityAgentFunction,
  performanceAgentFunction,
  readabilityAgentFunction,
  metaAgentFunction,
} from '../functions/resource';

/**
 * Amplify Gen 2 data schema for the Blind Multi-Agent Code Review application.
 *
 * Authorization design:
 * - Human identity rules (owner, ownersDefinedIn, authenticated) are declared
 *   at the model level.
 * - Lambda function resource rules are declared at the schema level only;
 *   per the Amplify Gen 2 API, `allow.resource()` is only valid there.
 *   Resource operations use 'query' | 'mutate' | 'listen' (not CRUD verbs).
 * - teamMemberIds and observerIds are string arrays, so `ownersDefinedIn`
 *   (the multi-owner variant) is used instead of `ownerDefinedIn`.
 *
 * PRE-UNLOCK READ GATE (Req 2.3, 6.7): AgentReview and DisagreementMap have NO
 * human authorization rule, so AppSync rejects every generated get/list/
 * subscription call from Cognito users on them. Humans read only through
 * getRevealedReviews / getRevealedDisagreementMap, JS pipeline resolvers that
 * load the parent Submission and return data only when unlocked === true and
 * the caller (sub, username or sub::username) is ownerId or is in
 * teamMemberIds / observerIds; otherwise they return [] / null, identical for
 * "locked", "missing" and "not a member". Lambdas keep IAM access via the
 * schema-level allow.resource rules. Reveal flow: the client subscribes to
 * onSubmissionUnlocked(id) (fired by the unlockSubmission mutation), then
 * calls both queries; a refetch on page load covers missed events.
 * Residual risks: the gate trusts Submission.ownerId/teamMemberIds matching
 * Cognito identifiers; the GSI names ('gsi-Submission.*') are Amplify
 * generated; any IAM principal with AppSync access (agents, admins) bypasses
 * the gate by design; onSubmissionUnlocked delivers the Submission payload to
 * anyone who knows the id (unguessable UUID) so its selection set should stay
 * minimal; the agent Lambdas are trusted not to disclose reviews pre-unlock.
 *
 * Requirements: 2.3, 2.4, 6.2, 6.3, 6.4, 6.5, 8.1
 */

const schema = a
  .schema({
    // ─── Submission ───────────────────────────────────────────────────────────
    Submission: a
      .model({
        ownerId: a.string().required(),
        status: a.enum([
          'PENDING',
          'IN_REVIEW',
          'READY_TO_UNLOCK',
          'UNLOCKED',
        ]),
        unlocked: a.boolean().default(false),
        codeText: a.string(),           // null when file upload is used
        s3Key: a.string(),              // null when pasted text is used
        language: a.string(),
        agentCount: a.integer().default(3),
        completedAgentCount: a.integer().default(0),
        // Array fields: invited team members and observers.
        // ownersDefinedIn allows any user whose sub/username is in the array
        // to satisfy the authorization rule.
        teamMemberIds: a.string().array(),
        observerIds: a.string().array(),
        // Relationships
        agentReviews: a.hasMany('AgentReview', 'submissionId'),
        disagreementMap: a.hasOne('DisagreementMap', 'submissionId'),
      })
      .authorization((allow) => [
        // Owner has full CRUD on their own submissions
        allow.owner().to(['create', 'read', 'update', 'delete']),
        // Any user listed in teamMemberIds can read the submission
        allow.ownersDefinedIn('teamMemberIds').to(['read']),
        // Any user listed in observerIds can read the submission
        allow.ownersDefinedIn('observerIds').to(['read']),
      ]),

    // ─── AgentReview ──────────────────────────────────────────────────────────
    // Core blind-review invariant: verdict, score, and annotations are readable
    // by human identities ONLY when parent Submission.unlocked === true.
    // A custom AppSync Lambda resolver enforces that gate at runtime (Task 12).
    // The schema-level `allow.authenticated().to(['read'])` grants the minimum
    // structural access; the custom resolver nulls out sensitive fields when
    // the parent submission is still locked.
    AgentReview: a
      .model({
        submissionId: a.id().required(),
        submission: a.belongsTo('Submission', 'submissionId'),
        agentRole: a.enum(['SECURITY', 'PERFORMANCE', 'READABILITY']),
        status: a.enum([
          'PENDING',
          'COMPLETE',
          'TIMED_OUT',
          'FAILED',
          'PARSE_ERROR',
        ]),
        // Sensitive fields — returned as null by the custom resolver until unlock
        verdict: a.enum(['APPROVE', 'REQUEST_CHANGES', 'NEEDS_DISCUSSION']),
        score: a.integer(),
        annotations: a.json(),   // LineAnnotation[] serialised as a JSON blob
      })
      // No real human access: Amplify rejects a model with an empty rule list,
      // so grant read to a Cognito group that is never created or assigned.
      // Lambdas use the schema-level IAM rules. Humans read through
      // getRevealedReviews (see PRE-UNLOCK READ GATE).
      .authorization((allow) => [allow.groups(['__NO_HUMAN_ACCESS__']).to(['read'])]),

    // ─── DisagreementMap ──────────────────────────────────────────────────────
    // Only visible to humans after the parent Submission is unlocked.
    // Same unlock-gate resolver pattern as AgentReview (Task 12).
    DisagreementMap: a
      .model({
        submissionId: a.id().required(),
        submission: a.belongsTo('Submission', 'submissionId'),
        status: a.enum(['PENDING', 'COMPLETE', 'FAILED']),
        // DisagreementEntry[] sorted descending by divergenceScore
        lineAnnotations: a.json().required(),
      })
      // Never-assigned group stands in for "no human access" (see AgentReview).
      // Humans read through getRevealedDisagreementMap.
      .authorization((allow) => [allow.groups(['__NO_HUMAN_ACCESS__']).to(['read'])]),

    // ─── getRevealedReviews / getRevealedDisagreementMap ──────────────────────
    // The only human read path for AgentReview / DisagreementMap.
    getRevealedReviews: a
      .query()
      .arguments({ submissionId: a.id().required() })
      .returns(a.ref('AgentReview').array())
      .authorization((allow) => [allow.authenticated('userPools')])
      .handler([
        a.handler.custom({ dataSource: a.ref('Submission'), entry: './revealCheck.js' }),
        a.handler.custom({ dataSource: a.ref('AgentReview'), entry: './revealedReviews.js' }),
      ]),

    getRevealedDisagreementMap: a
      .query()
      .arguments({ submissionId: a.id().required() })
      .returns(a.ref('DisagreementMap'))
      .authorization((allow) => [allow.authenticated('userPools')])
      .handler([
        a.handler.custom({ dataSource: a.ref('Submission'), entry: './revealCheck.js' }),
        a.handler.custom({
          dataSource: a.ref('DisagreementMap'),
          entry: './revealedDisagreementMap.js',
        }),
      ]),

    // Fires when unlockSubmission succeeds (custom mutations do not trigger the
    // generated onUpdateSubmission). Clients subscribe with the submission id.
    onSubmissionUnlocked: a
      .subscription()
      .for(a.ref('unlockSubmission'))
      .arguments({ id: a.id().required() })
      .authorization((allow) => [allow.authenticated('userPools')])
      .handler(a.handler.custom({ entry: './onSubmissionUnlocked.js' })),

    // ─── unlockSubmission ─────────────────────────────────────────────────────
    // Owner-only. Pipeline: CheckOwnership (GetItem) -> ConditionalUnlock
    // (atomic conditional UpdateItem). No Lambda involved.
    unlockSubmission: a
      .mutation()
      .arguments({ id: a.id().required() })
      .returns(a.ref('Submission'))
      .authorization((allow) => [allow.authenticated('userPools')])
      .handler([
        a.handler.custom({
          dataSource: a.ref('Submission'),
          entry: './unlockSubmissionCheckOwnership.js',
        }),
        a.handler.custom({
          dataSource: a.ref('Submission'),
          entry: './unlockSubmission.js',
        }),
      ]),
  })
  // ── Schema-level resource authorization ─────────────────────────────────────
  // allow.resource() is ONLY valid at the schema level in Amplify Gen 2.
  // Operations are 'query', 'mutate', 'listen' (not CRUD verbs).
  //
  // Intended access mapping:
  //   dispatcherFunction      — read Submission (query) + update status (mutate)
  //   securityAgentFunction   — read Submission (query) + write AgentReview (mutate)
  //   performanceAgentFunction — read Submission (query) + write AgentReview (mutate)
  //   readabilityAgentFunction — read Submission (query) + write AgentReview (mutate)
  //   metaAgentFunction       — read all AgentReviews (query) + write DisagreementMap (mutate)
  .authorization((allow) => [
    allow.resource(dispatcherFunction).to(['query', 'mutate']),
    allow.resource(securityAgentFunction).to(['query', 'mutate']),
    allow.resource(performanceAgentFunction).to(['query', 'mutate']),
    allow.resource(readabilityAgentFunction).to(['query', 'mutate']),
    allow.resource(metaAgentFunction).to(['query', 'mutate']),
  ]);

// Amplify Gen 2 schema types with multiple related models can exceed
// TypeScript's default instantiation depth limit (TS2589) when the type
// checker tries to fully expand ClientSchema<typeof schema>.
//
// Workaround: suppress the depth error with @ts-ignore on the export line.
// The runtime behaviour is completely unaffected — this only skips a
// structural type check that would otherwise always succeed at runtime.
// See: https://github.com/aws-amplify/amplify-data/issues/521
// @ts-ignore: TS2589 — type instantiation depth from recursive ClientSchema expansion
export type Schema = ClientSchema<typeof schema>;

export const data = defineData({
  schema,
  authorizationModes: {
    // Cognito User Pool is the default auth mode for all human-facing operations.
    defaultAuthorizationMode: 'userPool',
    // IAM authorization for Lambda functions is automatic in Amplify Gen 2:
    // when allow.resource() is declared in the schema, Amplify grants the
    // necessary AppSync IAM permissions to each function's execution role
    // without any additional configuration here.
  },
});
