# Design Document

## Overview

Blind Multi-Agent Code Review is a web application that submits code to three independent Amazon Bedrock agents (Security, Performance, Readability) for concurrent, isolated analysis. No agent sees another agent's output, and the submitter cannot view any results until they explicitly unlock the review. At the unlock moment, all verdicts appear simultaneously across every connected client. A Meta Agent then performs a disagreement analysis, surfacing lines of highest uncertainty for human attention.

The application is built on AWS Amplify Gen 2 as the load-bearing infrastructure layer. Amplify's TypeScript data model and declarative authorization rules are the **product mechanic** — the blind review guarantee is not a UI concern but an AppSync authorization invariant enforced server-side. The application targets the AWS Amplify Hackathon `#workplace-efficiency` category.

### Key Design Decisions

| Decision | Choice | Rationale |
|---|---|---|
| Authorization enforcement point | AppSync field-level auth rules on `verdict`, `score`, `annotations` fields | Cannot be bypassed from client; server rejects reads regardless of UI state |
| Unlock atomicity | DynamoDB conditional write via AppSync mutation with `condition: { unlocked: { eq: false } }` | Single atomic transition; partial reveals structurally impossible |
| Agent fan-out | Dispatcher Lambda → three parallel `Promise.allSettled` invocations via Step Functions Express or direct SDK calls | Agents start simultaneously; no ordering dependency |
| Real-time sync | AppSync WebSocket subscriptions on `onUpdateSubmission` and a custom `onReveal` subscription | Leverages Amplify's built-in subscription infrastructure |
| Bedrock structured output | Claude 3 Haiku via `InvokeModel` with JSON schema enforcement (`tool_choice: { type: "tool" }`) | Schema-compliant responses eliminate custom parsing; cheaper than Sonnet for hackathon scope |
| Agent isolation | Each agent Lambda has its own IAM role; Agent_Review records use `allow.resource(agentFn)` scoped per-function | An agent Lambda cannot read another agent's review even with valid credentials |

---

## Architecture

### High-Level Architecture

```mermaid
graph TB
    subgraph Client["Frontend (React + Amplify JS)"]
        UI[Review UI]
        Sub[Subscription Client]
    end

    subgraph Amplify_Backend["Amplify Gen 2 Backend"]
        Cognito[Amazon Cognito\nOwner / TeamMember / Observer]
        AppSync[AWS AppSync\nGraphQL API]
        DDB[(Amazon DynamoDB\nSubmission\nAgent_Review\nDisagreement_Map)]
        S3[(Amazon S3\nCode Files)]
    end

    subgraph Lambda_Layer["Lambda Functions"]
        Dispatcher[Dispatcher Lambda]
        SecAgent[Security Agent Lambda]
        PerfAgent[Performance Agent Lambda]
        ReadAgent[Readability Agent Lambda]
        MetaAgent[Meta Agent Lambda]
    end

    subgraph Bedrock_Layer["Amazon Bedrock"]
        Claude1[Claude 3 Haiku\nSecurity Prompt]
        Claude2[Claude 3 Haiku\nPerformance Prompt]
        Claude3[Claude 3 Haiku\nReadability Prompt]
        Claude4[Claude 3 Sonnet\nMeta Analysis]
    end

    UI -->|Cognito JWT| AppSync
    Sub -->|WebSocket| AppSync
    AppSync -->|Auth-enforced CRUD| DDB
    AppSync -->|File upload URL| S3
    AppSync -->|Trigger on PENDING| Dispatcher
    Dispatcher -->|Parallel invoke| SecAgent
    Dispatcher -->|Parallel invoke| PerfAgent
    Dispatcher -->|Parallel invoke| ReadAgent
    SecAgent -->|InvokeModel| Claude1
    PerfAgent -->|InvokeModel| Claude2
    ReadAgent -->|InvokeModel| Claude3
    SecAgent -->|Write Agent_Review| AppSync
    PerfAgent -->|Write Agent_Review| AppSync
    ReadAgent -->|Write Agent_Review| AppSync
    AppSync -->|onReveal subscription| Sub
    AppSync -->|Trigger Meta Agent on unlock| MetaAgent
    MetaAgent -->|InvokeModel| Claude4
    MetaAgent -->|Write Disagreement_Map| AppSync
```

### Submission + Agent Dispatch Sequence

```mermaid
sequenceDiagram
    actor Owner
    participant UI as React UI
    participant AppSync
    participant DDB as DynamoDB
    participant Dispatcher
    participant SecA as Security Agent
    participant PerfA as Performance Agent
    participant ReadA as Readability Agent

    Owner->>UI: Paste code / upload file
    UI->>AppSync: createSubmission mutation (Cognito JWT)
    AppSync->>DDB: PutItem status=PENDING, unlocked=false, owner=userId
    AppSync-->>UI: Submission ID
    AppSync->>Dispatcher: DynamoDB Stream event (INSERT, status=PENDING)
    
    par Parallel fan-out
        Dispatcher->>SecA: invoke(submissionId, codeContent)
        Dispatcher->>PerfA: invoke(submissionId, codeContent)
        Dispatcher->>ReadA: invoke(submissionId, codeContent)
    end
    
    Dispatcher->>AppSync: updateSubmission(status=IN_REVIEW)
    AppSync->>DDB: UpdateItem status=IN_REVIEW
    AppSync-->>UI: subscription update (IN_REVIEW)

    SecA->>AppSync: createAgentReview(verdict, score, annotations) [IAM auth]
    AppSync->>DDB: PutItem Agent_Review
    AppSync-->>UI: subscription update (1 of 3 finished)

    PerfA->>AppSync: createAgentReview(...) [IAM auth]
    ReadA->>AppSync: createAgentReview(...) [IAM auth]
    
    AppSync->>DDB: UpdateItem status=READY_TO_UNLOCK
    AppSync-->>UI: subscription update (READY_TO_UNLOCK)
```

### Unlock + Reveal Sequence

```mermaid
sequenceDiagram
    actor Owner
    participant UI as React UI
    participant AppSync
    participant DDB as DynamoDB
    participant MetaAgent
    participant AllClients as All Subscribed Clients

    Owner->>UI: Click Unlock
    UI->>AppSync: unlockSubmission(id) mutation [Cognito JWT, Owner group]
    AppSync->>DDB: UpdateItem unlocked=true WHERE unlocked=false (conditional)
    DDB-->>AppSync: Success (atomic CAS)
    
    AppSync->>AppSync: Resolve all Agent_Reviews (now readable)
    AppSync-->>AllClients: onReveal subscription event\n{ submission, agentReviews[] }
    
    Note over AllClients: All clients render all verdicts\nin same animation frame
    
    AppSync->>MetaAgent: invoke via DynamoDB Stream (INSERT on unlock record)
    MetaAgent->>AppSync: Fetch all Agent_Reviews [IAM]
    MetaAgent->>MetaAgent: Invoke Bedrock Meta Analysis
    MetaAgent->>AppSync: createDisagreementMap(lineAnnotations[]) [IAM]
    AppSync-->>AllClients: onDisagreementMap subscription event
```

### Disagreement Map Generation Sequence

```mermaid
sequenceDiagram
    participant MetaAgent as Meta Agent Lambda
    participant Bedrock as Bedrock (Claude 3 Sonnet)
    participant AppSync
    participant DDB as DynamoDB
    participant UI as Review UI

    MetaAgent->>AppSync: listAgentReviews(submissionId) [IAM role]
    AppSync-->>MetaAgent: [securityReview, perfReview, readabilityReview]
    
    MetaAgent->>Bedrock: InvokeModel with structured tool schema\n(all 3 reviews as input)
    Bedrock-->>MetaAgent: DisagreementMap JSON\n{ lines: [{lineNumber, divergenceScore, agents[]}] }
    
    MetaAgent->>MetaAgent: Validate schema, sort by divergenceScore DESC
    MetaAgent->>AppSync: createDisagreementMap(submissionId, lineAnnotations) [IAM]
    AppSync->>DDB: PutItem Disagreement_Map
    
    AppSync-->>UI: onDisagreementMap subscription event
    UI->>UI: Render inline code viewer\nwith heat-map line highlighting
```

---

## Components and Interfaces

### Frontend Component Tree

```
App
├── AuthProvider (Amplify Auth)
├── Router
│   ├── /submit → SubmissionPage
│   │   ├── CodeInputPanel
│   │   │   ├── PasteEditor (textarea, 50k char limit)
│   │   │   └── FileUploadDropzone (type + size validation)
│   │   └── SubmitButton
│   │
│   ├── /review/:id → ReviewPage
│   │   ├── AgentProgressBar (X of N agents finished — no verdicts)
│   │   ├── UnlockButton (visible only to Owner, enabled at READY_TO_UNLOCK)
│   │   ├── AgentReviewPanel (hidden until unlock)
│   │   │   ├── AgentReviewCard × 3 (verdict chip, score, annotations list)
│   │   │   └── RevealOverlay (simultaneous mount on Reveal_Event)
│   │   └── DisagreementMapPanel
│   │       ├── CodeViewer (line-highlighted, intensity = divergenceScore)
│   │       └── DisagreementLegend
│   │
│   └── /sessions → SessionListPage
│       └── SubmissionCard × N
│
└── SubscriptionManager (global AppSync WS connection)
    ├── useAgentProgressSubscription(submissionId)
    ├── useRevealSubscription(submissionId)
    └── useDisagreementMapSubscription(submissionId)
```

### GraphQL API Surface

```graphql
# Mutations
createSubmission(input: CreateSubmissionInput!): Submission
unlockSubmission(id: ID!): Submission          # Owner-only, atomic CAS
inviteUser(submissionId: ID!, userId: ID!, role: Role!): Submission

# Queries
getSubmission(id: ID!): Submission
listSubmissions: [Submission]                   # Owner sees own; Team/Observer see invited
getDisagreementMap(submissionId: ID!): DisagreementMap

# Subscriptions
onSubmissionStatusUpdate(id: ID!): Submission   # Progress counter
onReveal(submissionId: ID!): RevealEvent        # Custom subscription, fires on unlock
onDisagreementMap(submissionId: ID!): DisagreementMap
```

### Lambda Function Interfaces

```typescript
// Dispatcher Lambda
interface DispatcherEvent {
  Records: DynamoDBStreamRecord[];  // INSERT events on Submission table
}

// Agent Lambda (Security / Performance / Readability)
interface AgentInput {
  submissionId: string;
  codeContent: string;   // plaintext or S3 key resolved by Dispatcher
  agentRole: 'SECURITY' | 'PERFORMANCE' | 'READABILITY';
}

interface AgentOutput {
  submissionId: string;
  verdict: 'APPROVE' | 'REQUEST_CHANGES' | 'NEEDS_DISCUSSION';
  score: number;          // 0–100
  annotations: LineAnnotation[];
  agentRole: string;
}

interface LineAnnotation {
  lineNumber: number;
  severity: 'INFO' | 'WARNING' | 'ERROR';
  comment: string;
}

// Meta Agent Lambda
interface MetaAgentInput {
  submissionId: string;
}

interface DisagreementEntry {
  lineNumber: number;
  divergenceScore: number;   // 0.0–1.0
  agentsAnnotating: string[];
  agentsSkipping: string[];
}
```

---

## Data Models

### Amplify Gen 2 TypeScript Schema

```typescript
// amplify/data/resource.ts
import { type ClientSchema, a, defineData } from '@aws-amplify/backend';
import {
  dispatcherFunction,
  securityAgentFunction,
  performanceAgentFunction,
  readabilityAgentFunction,
  metaAgentFunction,
} from '../functions/resource';

const schema = a.schema({
  // ─── Submission ───────────────────────────────────────────────────────────
  Submission: a.model({
    ownerId: a.string().required(),
    status: a.enum(['PENDING', 'IN_REVIEW', 'READY_TO_UNLOCK', 'UNLOCKED']),
    unlocked: a.boolean().default(false),
    codeText: a.string(),           // null when file upload used
    s3Key: a.string(),              // null when pasted text used
    language: a.string(),
    agentCount: a.integer().default(3),
    completedAgentCount: a.integer().default(0),
    teamMemberIds: a.string().array(),   // invited user IDs
    observerIds: a.string().array(),
    agentReviews: a.hasMany('AgentReview', 'submissionId'),
    disagreementMap: a.hasOne('DisagreementMap', 'submissionId'),
  })
  .authorization(rules => [
    // Owner can CRUD their own submissions
    rules.owner().to(['create', 'read', 'update', 'delete']),
    // TeamMembers listed in teamMemberIds can read
    rules.ownerDefinedIn('teamMemberIds').to(['read']),
    // Observers listed in observerIds can read
    rules.ownerDefinedIn('observerIds').to(['read']),
    // Lambda functions can write status updates
    rules.resource(dispatcherFunction).to(['read', 'update']),
    rules.resource(securityAgentFunction).to(['read', 'update']),
    rules.resource(performanceAgentFunction).to(['read', 'update']),
    rules.resource(readabilityAgentFunction).to(['read', 'update']),
    rules.resource(metaAgentFunction).to(['read']),
  ]),

  // ─── Agent_Review ─────────────────────────────────────────────────────────
  // Core blind-review invariant: verdict, score, and annotations fields are
  // readable by human identities ONLY when parent Submission.unlocked = true.
  // This is enforced by routing all human reads through a custom resolver
  // that checks the parent unlocked flag before returning the sensitive fields.
  // The Lambda agent roles use IAM authorization (allow.resource) and can
  // always write their own review; they cannot read sibling reviews.
  AgentReview: a.model({
    submissionId: a.id().required(),
    submission: a.belongsTo('Submission', 'submissionId'),
    agentRole: a.enum(['SECURITY', 'PERFORMANCE', 'READABILITY']),
    status: a.enum(['PENDING', 'COMPLETE', 'TIMED_OUT', 'FAILED', 'PARSE_ERROR']),
    // Sensitive fields — hidden until unlock
    verdict: a.enum(['APPROVE', 'REQUEST_CHANGES', 'NEEDS_DISCUSSION']),
    score: a.integer(),
    annotations: a.json(),   // LineAnnotation[] as JSON blob
  })
  .authorization(rules => [
    // Each agent can create/update only its own role's review
    rules.resource(securityAgentFunction).to(['create', 'update']),
    rules.resource(performanceAgentFunction).to(['create', 'update']),
    rules.resource(readabilityAgentFunction).to(['create', 'update']),
    // Meta agent needs to read all reviews after unlock
    rules.resource(metaAgentFunction).to(['read']),
    // Dispatcher can read status (not sensitive fields) for progress tracking
    rules.resource(dispatcherFunction).to(['read']),
    // Human reads: authenticated users who have access to the parent Submission.
    // The custom resolver enforces the unlocked gate before returning
    // verdict/score/annotations — returning null for those fields when unlocked=false.
    rules.authenticated().to(['read']),
  ]),

  // ─── DisagreementMap ──────────────────────────────────────────────────────
  DisagreementMap: a.model({
    submissionId: a.id().required(),
    submission: a.belongsTo('Submission', 'submissionId'),
    status: a.enum(['PENDING', 'COMPLETE', 'FAILED']),
    lineAnnotations: a.json().required(),  // DisagreementEntry[] sorted DESC by divergenceScore
  })
  .authorization(rules => [
    rules.resource(metaAgentFunction).to(['create', 'update']),
    // Only readable by humans after the parent submission is unlocked.
    // Same unlocked-gate resolver pattern as AgentReview.
    rules.authenticated().to(['read']),
  ]),
});

export type Schema = ClientSchema<typeof schema>;

export const data = defineData({
  schema,
  authorizationModes: {
    defaultAuthorizationMode: 'userPool',
    // IAM mode is used by all Lambda functions
    iamAuthorization: true,
  },
});
```

### DynamoDB Table Layout

| Table | Partition Key | Sort Key | GSI | Notes |
|---|---|---|---|---|
| Submission | `id` (UUID) | — | `ownerId-index`, `status-index` | Stream enabled, NEW_IMAGE only |
| AgentReview | `id` (UUID) | — | `submissionId-index`, `submissionId-agentRole-index` | Unique per (submissionId, agentRole) enforced in Lambda |
| DisagreementMap | `id` (UUID) | — | `submissionId-index` | One record per Submission |

### Unlock Guard — Custom Resolver Pattern

The `unlockSubmission` mutation uses a custom AppSync resolver (Pipeline resolver) with two pipeline functions:

1. **CheckOwnership**: Verifies `ctx.identity.username === submission.ownerId`.
2. **ConditionalUnlock**: Executes a DynamoDB `UpdateItem` with:
   ```
   ConditionExpression: "unlocked = :false"
   UpdateExpression: "SET unlocked = :true, status = :unlocked"
   ```
   If the condition fails (already unlocked or concurrent unlock), AppSync returns a `ConflictError`.

The `onReveal` subscription is triggered by an AppSync mutation resolver that fires immediately after a successful conditional write, bundling all `AgentReview` records in the subscription payload.

### Pre-Unlock Read Denial — Field-Level Guard

For the `AgentReview` model, verdict/score/annotations are gated through a **custom Lambda resolver** (not the auto-generated one) that:

1. Loads the parent `Submission` record.
2. If `submission.unlocked === false`, returns `null` for `verdict`, `score`, and `annotations` regardless of the caller's Cognito group.
3. If `submission.unlocked === true`, returns the full record.

This satisfies Requirement 6.7 (pre-unlock read denial invariant) server-side.

---

## AppSync Authorization Rules Deep Dive

### Authorization Matrix

| Action | Owner | TeamMember | Observer | Agent Lambda | Unauthenticated |
|---|---|---|---|---|---|
| Create Submission | ✅ | ❌ | ❌ | ❌ | ❌ |
| Read Submission metadata | ✅ | ✅ (invited) | ✅ (invited) | ✅ (own role) | ❌ |
| Unlock Submission | ✅ (own) | ❌ | ❌ | ❌ | ❌ |
| Read AgentReview (locked) | ❌ | ❌ | ❌ | ✅ (own role only) | ❌ |
| Read AgentReview (unlocked) | ✅ | ✅ (invited) | ✅ (invited) | ✅ (meta only) | ❌ |
| Write AgentReview | ❌ | ❌ | ❌ | ✅ (own role only) | ❌ |
| Read DisagreementMap (locked) | ❌ | ❌ | ❌ | ❌ | ❌ |
| Read DisagreementMap (unlocked) | ✅ | ✅ | ✅ | ✅ (meta) | ❌ |
| Any mutation | ❌ | ❌ | ✅ blocked | ❌ | ❌ |

### Agent Isolation Invariant (Req 2.7)

Each agent Lambda function is defined as a separate Amplify resource and registered separately in `allow.resource()`:

```typescript
// Security Agent can ONLY create/update its own review
rules.resource(securityAgentFunction).to(['create', 'update'])
// Performance Agent is independently scoped
rules.resource(performanceAgentFunction).to(['create', 'update'])
```

The agent functions are **not** granted `read` on `AgentReview`. When an agent needs to write its result, it calls `createAgentReview` via AppSync with its IAM role — AppSync enforces that this role cannot query other agents' reviews.

The Meta Agent (`metaAgentFunction`) is the only function with read access to all reviews, and only invoked after unlock.

---

## Lambda Fan-Out Pattern

### Dispatcher Lambda

```typescript
// amplify/functions/dispatcher/handler.ts
import { DynamoDBStreamEvent } from 'aws-lambda';
import { LambdaClient, InvokeCommand } from '@aws-sdk/client-lambda';

const lambda = new LambdaClient({});

export const handler = async (event: DynamoDBStreamEvent) => {
  for (const record of event.Records) {
    if (record.eventName !== 'INSERT') continue;
    const submission = unmarshall(record.dynamodb!.NewImage!);
    if (submission.status !== 'PENDING') continue;

    const codeContent = submission.codeText
      ?? await resolveS3Content(submission.s3Key);

    const agentPayloads = [
      { agentRole: 'SECURITY', functionName: process.env.SECURITY_AGENT_FN! },
      { agentRole: 'PERFORMANCE', functionName: process.env.PERFORMANCE_AGENT_FN! },
      { agentRole: 'READABILITY', functionName: process.env.READABILITY_AGENT_FN! },
    ];

    // Fan out concurrently — agents run in parallel, isolated
    await Promise.allSettled(
      agentPayloads.map(({ agentRole, functionName }) =>
        lambda.send(new InvokeCommand({
          FunctionName: functionName,
          InvocationType: 'Event',  // async, non-blocking
          Payload: JSON.stringify({
            submissionId: submission.id,
            codeContent,
            agentRole,
          }),
        }))
      )
    );

    // Update submission status to IN_REVIEW
    await updateSubmissionStatus(submission.id, 'IN_REVIEW');
  }
};
```

### Agent Lambda (Security / Performance / Readability)

```typescript
// amplify/functions/security-agent/handler.ts
import { BedrockRuntimeClient, InvokeModelCommand } from '@aws-sdk/client-bedrock-runtime';

const bedrock = new BedrockRuntimeClient({ region: process.env.AWS_REGION });

const SYSTEM_PROMPTS = {
  SECURITY: `You are a senior application security engineer performing a blind code review.
Your task is to identify security vulnerabilities, injection risks, insecure patterns,
hardcoded secrets, and authentication/authorization flaws. Focus exclusively on security.
Do not comment on style, performance, or readability. Return structured JSON only.`,

  PERFORMANCE: `You are a senior performance engineer performing a blind code review.
Identify algorithmic complexity issues (Big-O), memory leaks, unnecessary allocations,
blocking I/O, N+1 query patterns, and runtime bottlenecks. Return structured JSON only.`,

  READABILITY: `You are a senior software engineer specializing in code quality.
Assess naming clarity, comment quality, cyclomatic complexity, function length,
single-responsibility adherence, and overall maintainability. Return structured JSON only.`,
} as const;

const REVIEW_TOOL_SCHEMA = {
  name: 'submit_code_review',
  description: 'Submit the structured code review result',
  input_schema: {
    type: 'object',
    properties: {
      verdict: { type: 'string', enum: ['APPROVE', 'REQUEST_CHANGES', 'NEEDS_DISCUSSION'] },
      score: { type: 'integer', minimum: 0, maximum: 100 },
      annotations: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            lineNumber: { type: 'integer' },
            severity: { type: 'string', enum: ['INFO', 'WARNING', 'ERROR'] },
            comment: { type: 'string' },
          },
          required: ['lineNumber', 'severity', 'comment'],
        },
      },
    },
    required: ['verdict', 'score', 'annotations'],
  },
};

export const handler = async (event: AgentInput) => {
  const { submissionId, codeContent, agentRole } = event;

  let attempt = 0;
  let lastError: Error | null = null;

  while (attempt < 3) {
    try {
      const response = await bedrock.send(new InvokeModelCommand({
        modelId: 'anthropic.claude-3-haiku-20240307-v1:0',
        contentType: 'application/json',
        accept: 'application/json',
        body: JSON.stringify({
          anthropic_version: 'bedrock-2023-05-31',
          max_tokens: 4096,
          system: SYSTEM_PROMPTS[agentRole],
          tools: [REVIEW_TOOL_SCHEMA],
          tool_choice: { type: 'tool', name: 'submit_code_review' },
          messages: [{
            role: 'user',
            content: `Review the following code:\n\n\`\`\`\n${codeContent}\n\`\`\``,
          }],
        }),
      }));

      const parsed = JSON.parse(new TextDecoder().decode(response.body));
      const toolUse = parsed.content.find((b: any) => b.type === 'tool_use');
      
      if (!toolUse) throw new Error('No tool_use block in response');
      
      const review: AgentOutput = {
        submissionId,
        agentRole,
        ...toolUse.input,
      };

      await writeAgentReview(review, 'COMPLETE');
      await incrementCompletedCount(submissionId);
      return;

    } catch (err) {
      lastError = err as Error;
      attempt++;
      if (attempt < 3) {
        await sleep(1000 * Math.pow(2, attempt - 1));  // 1s, 2s backoff
      }
    }
  }

  // All retries exhausted
  if (lastError?.message?.includes('parse') || lastError?.message?.includes('schema')) {
    await writeAgentReview({ submissionId, agentRole }, 'PARSE_ERROR');
  } else {
    await writeAgentReview({ submissionId, agentRole }, 'TIMED_OUT');
  }
  await incrementCompletedCount(submissionId);
};
```

### Meta Agent Lambda

```typescript
// amplify/functions/meta-agent/handler.ts
const META_SYSTEM_PROMPT = `You are a code review meta-analyst.
You will receive three independent code reviews (security, performance, readability)
for the same code. Your task is to identify every line number where at least two
reviewers produced differing annotations. For each such line, compute a divergence
score from 0.0 to 1.0 based on the magnitude of disagreement. A score of 1.0 means
all three reviewers reached opposite conclusions; 0.0 means perfect agreement.
Return structured JSON only via the provided tool.`;

const DISAGREEMENT_TOOL_SCHEMA = {
  name: 'submit_disagreement_map',
  description: 'Submit the disagreement analysis',
  input_schema: {
    type: 'object',
    properties: {
      lines: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            lineNumber: { type: 'integer' },
            divergenceScore: { type: 'number', minimum: 0.0, maximum: 1.0 },
            agentsAnnotating: { type: 'array', items: { type: 'string' } },
            agentsSkipping: { type: 'array', items: { type: 'string' } },
          },
          required: ['lineNumber', 'divergenceScore', 'agentsAnnotating', 'agentsSkipping'],
        },
      },
    },
    required: ['lines'],
  },
};
```

---

## Real-Time Subscription Flow

### Subscription Architecture

Amplify Gen 2 auto-generates `onCreate`, `onUpdate`, and `onDelete` subscriptions for every model. The application uses:

1. **`onUpdateSubmission(filter: { id: { eq: submissionId } })`** — delivers progress updates (status transitions, `completedAgentCount`). No sensitive data exposed.

2. **Custom `onReveal` subscription** — fires immediately after the conditional unlock write succeeds. The resolver bundles all `AgentReview` records (now readable) into a single subscription event, ensuring every client receives all verdicts in one WebSocket message rather than three separate messages.

3. **`onCreateDisagreementMap(filter: { submissionId: { eq: submissionId } })`** — fires when the Meta Agent writes the analysis result.

### Client Subscription Setup

```typescript
// hooks/useReviewSubscriptions.ts
import { generateClient } from 'aws-amplify/data';
import type { Schema } from '../amplify/data/resource';

const client = generateClient<Schema>();

export function useReviewSubscriptions(submissionId: string) {
  useEffect(() => {
    // Progress counter — no verdicts
    const statusSub = client.models.Submission
      .onUpdate({ filter: { id: { eq: submissionId } } })
      .subscribe({ next: (data) => updateProgressState(data) });

    // The reveal — all verdicts arrive simultaneously
    const revealSub = client.models.AgentReview
      .onCreate({ filter: { submissionId: { eq: submissionId } } })
      .subscribe({ next: (review) => {
        // Batch updates: collect all three reviews before rendering
        // Uses React 18 automatic batching — single re-render per flush
        addRevealedReview(review);
      }});

    // Disagreement map
    const mapSub = client.models.DisagreementMap
      .onCreate({ filter: { submissionId: { eq: submissionId } } })
      .subscribe({ next: (map) => setDisagreementMap(map) });

    return () => {
      statusSub.unsubscribe();
      revealSub.unsubscribe();
      mapSub.unsubscribe();
    };
  }, [submissionId]);
}
```

### Post-Unlock Client Reconnect (Req 7.3)

Clients that connect after unlock receive the current state via standard query:

```typescript
// ReviewPage.tsx — initial data load
const { data: submission } = await client.models.Submission.get({ id });
if (submission.unlocked) {
  // Fetch already-revealed reviews
  const { data: reviews } = await client.models.AgentReview.list({
    filter: { submissionId: { eq: id } },
  });
  setRevealedReviews(reviews);
}
```

---

## Error Handling

### Lambda Error Handling Matrix

| Failure Type | Handling | User Feedback |
|---|---|---|
| Bedrock throttle | Exponential backoff: 1s → 2s → 4s (up to 32s, Req 11.1) | None while retrying |
| Bedrock non-200 after retries | Write `TIMED_OUT` AgentReview, increment count | Warning banner per Req 11.3 |
| Bedrock schema parse error | Write `PARSE_ERROR` AgentReview, log raw response to CloudWatch | Warning banner |
| DynamoDB unlock conflict | Return `ConflictError` to AppSync | UI shows "refresh and retry" (Req 11.4) |
| S3 upload failure | AppSync mutation returns error | Form retains file selection (Req 11.5) |
| Meta Agent timeout (60s) | CloudWatch alarm triggers notification | UI shows raw reviews + retriable notice (Req 5.7) |

### CloudWatch Structured Logging

All Lambda functions emit structured JSON logs:

```typescript
function logError(context: {
  requestId: string;
  submissionId: string;
  errorType: string;
  errorMessage: string;
  agentRole?: string;
}) {
  console.error(JSON.stringify({
    timestamp: new Date().toISOString(),
    level: 'ERROR',
    ...context,
  }));
}
```

### Amplify Gen 2 Function Definitions

```typescript
// amplify/functions/resource.ts
import { defineFunction } from '@aws-amplify/backend';

export const dispatcherFunction = defineFunction({
  name: 'dispatcher',
  timeoutSeconds: 30,
  environment: {
    SECURITY_AGENT_FN: 'security-agent',
    PERFORMANCE_AGENT_FN: 'performance-agent',
    READABILITY_AGENT_FN: 'readability-agent',
  },
});

export const securityAgentFunction = defineFunction({
  name: 'security-agent',
  timeoutSeconds: 120,
});

export const performanceAgentFunction = defineFunction({
  name: 'performance-agent',
  timeoutSeconds: 120,
});

export const readabilityAgentFunction = defineFunction({
  name: 'readability-agent',
  timeoutSeconds: 120,
});

export const metaAgentFunction = defineFunction({
  name: 'meta-agent',
  timeoutSeconds: 60,
});
```

```typescript
// amplify/backend.ts
import { defineBackend } from '@aws-amplify/backend';
import { auth } from './auth/resource';
import { data } from './data/resource';
import { storage } from './storage/resource';
import {
  dispatcherFunction,
  securityAgentFunction,
  performanceAgentFunction,
  readabilityAgentFunction,
  metaAgentFunction,
} from './functions/resource';
import { Effect, PolicyStatement } from 'aws-cdk-lib/aws-iam';

const backend = defineBackend({
  auth,
  data,
  storage,
  dispatcherFunction,
  securityAgentFunction,
  performanceAgentFunction,
  readabilityAgentFunction,
  metaAgentFunction,
});

// Grant Bedrock access to agent functions
const bedrockPolicy = new PolicyStatement({
  effect: Effect.ALLOW,
  actions: ['bedrock:InvokeModel'],
  resources: ['arn:aws:bedrock:*::foundation-model/anthropic.claude-3-haiku-20240307-v1:0'],
});

const metaBedrockPolicy = new PolicyStatement({
  effect: Effect.ALLOW,
  actions: ['bedrock:InvokeModel'],
  resources: ['arn:aws:bedrock:*::foundation-model/anthropic.claude-3-sonnet-20240229-v1:0'],
});

backend.securityAgentFunction.resources.lambda.addToRolePolicy(bedrockPolicy);
backend.performanceAgentFunction.resources.lambda.addToRolePolicy(bedrockPolicy);
backend.readabilityAgentFunction.resources.lambda.addToRolePolicy(bedrockPolicy);
backend.metaAgentFunction.resources.lambda.addToRolePolicy(metaBedrockPolicy);

// DynamoDB stream trigger for Dispatcher
const submissionTable = backend.data.resources.tables['Submission'];
backend.dispatcherFunction.resources.lambda.addEventSource(
  new DynamoDBEventSource(submissionTable, {
    startingPosition: StartingPosition.LATEST,
    filters: [FilterCriteria.filter({ eventName: FilterRule.isEqual('INSERT') })],
  })
);
```

---

## Testing Strategy

### Dual Testing Approach

The application uses a combination of property-based tests (for pure business logic invariants), unit tests (for specific edge cases), and integration tests (for infrastructure wiring).

### Property-Based Testing

The four core correctness invariants from the requirements map directly to property-based tests. The application uses **fast-check** (TypeScript) as the PBT library.

Each property test runs a minimum of **100 iterations** (fast-check default). Each test is tagged with a comment in the format: `Feature: blind-multi-agent-code-review, Property N: <property_text>`.

**Testing scope**: Properties apply to pure business logic functions extracted from Lambda handlers — the Bedrock parsing pipeline, the disagreement score calculator, the access control predicate, and the unlock guard. Infrastructure behavior (DynamoDB, AppSync) is verified with integration tests.

### Unit Tests

Unit tests cover:
- Submission form validation (character limit, file type allowlist, file size)
- Agent progress counter logic (X of N calculation, TIMED_OUT counting toward total)
- Disagreement map rendering (line highlight intensity mapping from divergence score)
- Error banner rendering when at least one AgentReview is FAILED or TIMED_OUT
- Post-unlock reconnect logic (immediate display without new unlock)

### Integration Tests

Integration tests (run against `ampx sandbox`) cover:
- End-to-end submission → agent dispatch → unlock → reveal flow with 2–3 representative examples
- AppSync authorization rejection (403 for non-Owner unlock attempt)
- Real-time subscription delivery timing (agent progress and reveal events)
- S3 upload and key recording
- CloudWatch structured log emission

### PBT Library Selection and Configuration

The property tests use **fast-check** (TypeScript, MIT license) with a minimum of 100 iterations per property (fast-check default). Each test is tagged with a comment in the format `Feature: blind-multi-agent-code-review, Property N: <property_text>` referencing the corresponding design property.

---

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system — essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: Pre-Unlock Read Denial

*For any* human Cognito identity (Owner, TeamMember, or Observer) and any AgentReview record whose parent Submission has `unlocked = false`, the access control predicate SHALL return `false` for reads of `verdict`, `score`, and `annotations`, regardless of the caller's group membership or relationship to the Submission.

**Validates: Requirements 2.3, 6.7**

---

### Property 2: Agent Isolation Invariant

*For any* two distinct agent roles A and B processing the same Submission, the authorization predicate SHALL return `false` when role A's execution identity attempts to read the AgentReview record written by role B.

**Validates: Requirements 2.4, 2.7**

---

### Property 3: Submission Input Validation

*For any* input (text string or file descriptor), the validation function SHALL accept it if and only if: (a) for pasted text, the length is ≤ 50,000 characters; or (b) for file uploads, the file extension is in the allowed-types list AND the file size is ≤ 1 MB. All other inputs SHALL be rejected with a descriptive error.

**Validates: Requirements 1.1, 1.2, 1.5, 1.6, 1.7**

---

### Property 4: Dispatcher Payload Isolation

*For any* valid Submission record, the payload constructed by the Dispatcher for each agent invocation SHALL contain exactly `submissionId` and `codeContent` — no AgentReview data, no other Agent's payload data, and no Submission fields beyond those two.

**Validates: Requirements 2.2**

---

### Property 5: Unlock Authorization Guard

*For any* (callerId, submission) pair, the unlock authorization predicate SHALL return `true` if and only if `callerId === submission.ownerId` AND `submission.status === 'READY_TO_UNLOCK'`. Any other combination — wrong caller, wrong status, or both — SHALL return `false`.

**Validates: Requirements 4.1, 4.7, 4.8, 6.2**

---

### Property 6: Post-Unlock Read Access

*For any* authenticated Cognito identity that is the Owner, an invited TeamMember, or an invited Observer of a Submission with `unlocked = true`, the access control predicate SHALL return `true` for reads of AgentReview sensitive fields (`verdict`, `score`, `annotations`) and DisagreementMap records for that Submission.

**Validates: Requirements 4.5, 6.3, 6.4**

---

### Property 7: Disagreement Accuracy Invariant

*For any* set of three AgentReview records for the same Submission, the disagreement calculator SHALL include in the DisagreementMap every line number where at least two agents produced differing annotations, each with a divergence score strictly greater than 0.0 — and SHALL assign a divergence score of exactly 0.0 to every line where all three agents produced identical annotations (or no annotations).

**Validates: Requirements 5.2, 5.3, 5.5, 5.6**

---

### Property 8: Disagreement Map Sort Order

*For any* DisagreementMap output, the `lineAnnotations` array SHALL be sorted in descending order of `divergenceScore`. That is, for every adjacent pair (lines[i], lines[i+1]), `lines[i].divergenceScore >= lines[i+1].divergenceScore`.

**Validates: Requirements 5.3**

---

### Property 9: Bedrock Response Round-Trip

*For any* valid AgentReview record produced by parsing a Bedrock tool-use response, serializing the record to JSON and then deserializing it SHALL produce an AgentReview that is structurally equivalent to the original — all fields (`verdict`, `score`, `annotations`, `agentRole`, `submissionId`) preserved without loss or mutation.

**Validates: Requirements 9.7**

---

### Property 10: Exponential Backoff Calculator

*For any* attempt number N in the range [1, 5], the backoff delay calculator SHALL return `min(1000 × 2^(N−1), 32000)` milliseconds — yielding 1 s, 2 s, 4 s, 8 s, and 16 s for attempts 1–5, and capping at 32 s for all higher attempt numbers.

**Validates: Requirements 11.1**
