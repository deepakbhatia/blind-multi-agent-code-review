# Implementation Plan: Blind Multi-Agent Code Review

## Overview

Implement the full Blind Multi-Agent Code Review application on AWS Amplify Gen 2. Tasks are ordered for a hackathon context: the backend infrastructure and data layer come first so the app reaches a deployable state as early as possible, followed by the core review pipeline, then the frontend, and finally testing and polish. Each task builds on the previous one with no orphaned code.

## Tasks

- [x] 1. Scaffold Amplify Gen 2 project and core directory structure
  - Run `npm create amplify@latest` (or equivalent) to initialize the Amplify Gen 2 project in the workspace root
  - Create directory layout: `amplify/auth/`, `amplify/data/`, `amplify/storage/`, `amplify/functions/`, `src/`, `src/hooks/`, `src/components/`, `src/pages/`
  - Add a root `package.json` with scripts for `dev`, `build`, and `sandbox`
  - Add a `tsconfig.json` configured for strict TypeScript
  - Install core dependencies: `@aws-amplify/backend`, `@aws-amplify/backend-cli`, `aws-amplify`, `react`, `react-dom`, `typescript`
  - Install dev dependencies: `vitest`, `@vitest/ui`, `fast-check`, `@types/react`, `@types/node`
  - _Requirements: 8.1, 8.5_

- [x] 2. Define Amplify Auth resource and Cognito user groups
  - Create `amplify/auth/resource.ts` with `defineAuth` configuring a Cognito User Pool
  - Define three user groups in the auth resource: `Owner`, `TeamMember`, `Observer`
  - Export `auth` for use in `amplify/backend.ts`
  - _Requirements: 6.1, 8.4_

- [x] 3. Define Amplify Storage resource for file uploads
  - Create `amplify/storage/resource.ts` with `defineStorage` for the S3 bucket
  - Configure per-owner access controls: authenticated users can write to `code-uploads/{identity_id}/*`, read their own uploads only
  - Export `storage` for use in `amplify/backend.ts`
  - _Requirements: 1.3, 8.3_

- [x] 4. Define Lambda function resources
  - Create `amplify/functions/resource.ts` exporting five `defineFunction` calls: `dispatcherFunction` (30 s timeout), `securityAgentFunction` (120 s), `performanceAgentFunction` (120 s), `readabilityAgentFunction` (120 s), `metaAgentFunction` (60 s)
  - Add `SECURITY_AGENT_FN`, `PERFORMANCE_AGENT_FN`, `READABILITY_AGENT_FN` environment variables on `dispatcherFunction`
  - Create stub `handler.ts` files for each function so the project compiles
  - _Requirements: 8.2_

- [x] 5. Define Amplify Gen 2 data models and authorization rules
  - Create `amplify/data/resource.ts` with the full `a.schema` definition for `Submission`, `AgentReview`, and `DisagreementMap` as specified in the design
  - Apply authorization rules exactly as designed: `rules.owner()`, `rules.ownerDefinedIn('teamMemberIds')`, `rules.ownerDefinedIn('observerIds')`, and per-function `rules.resource(...)` for each Lambda
  - Configure `defineData` with `defaultAuthorizationMode: 'userPool'` and `iamAuthorization: true`
  - Export `data` for use in `amplify/backend.ts`
  - _Requirements: 2.3, 2.4, 6.2, 6.3, 6.4, 6.5, 8.1_

- [x] 6. Wire Amplify backend and add IAM policies and DynamoDB stream trigger
  - Create `amplify/backend.ts` composing `auth`, `data`, `storage`, and all five function resources via `defineBackend`
  - Add `bedrock:InvokeModel` IAM policy statements for Claude 3 Haiku on the three agent functions and Claude 3 Sonnet on the meta-agent function
  - Attach the `DynamoDBEventSource` stream trigger on the `Submission` table to `dispatcherFunction`, filtering for `INSERT` events only
  - _Requirements: 8.2, 9.1, 9.2, 9.3, 9.4_

- [x] 7. Checkpoint — verify `ampx sandbox` provisions successfully
  - Ensure all tests pass, ask the user if questions arise.
  - Run `ampx sandbox` and confirm AppSync API, DynamoDB tables, Cognito User Pool, S3 bucket, and all Lambda functions are created without errors
  - Fix any CDK synthesis or IAM permission errors before proceeding

- [x] 8. Implement Dispatcher Lambda handler
  - Create `amplify/functions/dispatcher/handler.ts` with the full fan-out logic from the design
  - Parse DynamoDB Stream `INSERT` events, skip non-`PENDING` records
  - Resolve code content: use `codeText` directly or fetch from S3 via `GetObjectCommand` when `s3Key` is set
  - Invoke all three agent Lambdas concurrently via `Promise.allSettled` with `InvocationType: 'Event'`
  - After fan-out, call an AppSync mutation to update `Submission.status` to `IN_REVIEW`
  - Log all errors to CloudWatch with structured JSON (requestId, submissionId, errorType, errorMessage)
  - _Requirements: 2.1, 2.2, 8.6, 11.6_

- [x] 9. Implement shared agent utilities
  - Create `amplify/functions/shared/bedrockClient.ts` exporting a configured `BedrockRuntimeClient`
  - Create `amplify/functions/shared/appSyncClient.ts` with `writeAgentReview(review, status)` and `incrementCompletedCount(submissionId)` helpers using `@aws-sdk/client-appsync` or the generated Amplify client with IAM auth
  - Create `amplify/functions/shared/backoff.ts` exporting `exponentialBackoffMs(attempt: number): number` implementing `min(1000 × 2^(attempt−1), 32000)`
  - Create `amplify/functions/shared/logger.ts` exporting `logError(context)` that emits structured JSON to CloudWatch
  - _Requirements: 11.1, 11.6_

- [x] 10. Implement Security, Performance, and Readability Agent Lambda handlers
  - Create `amplify/functions/security-agent/handler.ts`, `amplify/functions/performance-agent/handler.ts`, and `amplify/functions/readability-agent/handler.ts`, each sharing the retry/backoff/logging pattern from the design
  - Embed the three system prompts (`SECURITY`, `PERFORMANCE`, `READABILITY`) exactly as specified in the design
  - Use the `submit_code_review` tool schema with `tool_choice: { type: 'tool', name: 'submit_code_review' }` to enforce structured JSON output
  - On success: call `writeAgentReview` with status `COMPLETE` and call `incrementCompletedCount`
  - On parse/schema failure after retries: write `PARSE_ERROR`, log raw response, call `incrementCompletedCount`
  - On other failures after retries: write `TIMED_OUT`, call `incrementCompletedCount`
  - _Requirements: 2.5, 9.1, 9.2, 9.3, 9.5, 9.6, 11.1, 11.2_

- [x] 11. Implement automatic `READY_TO_UNLOCK` status transition
  - In `amplify/functions/shared/appSyncClient.ts` extend `incrementCompletedCount` to compare the new `completedAgentCount` against `agentCount`; if equal, update `Submission.status` to `READY_TO_UNLOCK`
  - Handle the case where an agent times out within 120 seconds by marking `TIMED_OUT` and still counting it toward the finished total
  - _Requirements: 3.1, 3.2, 3.4_

- [x] 12. Implement the `unlockSubmission` custom resolver (unlock atomicity)
  - Create `amplify/functions/unlock-resolver/handler.ts` (or configure a Pipeline resolver in the Amplify custom resolver directory) with two pipeline stages: `CheckOwnership` and `ConditionalUnlock`
  - `CheckOwnership`: verify `ctx.identity.username === submission.ownerId`; return `UNAUTHORIZED` GraphQL error if not
  - `ConditionalUnlock`: execute DynamoDB `UpdateItem` with `ConditionExpression: "unlocked = :false"` and `UpdateExpression: "SET unlocked = :true, status = :unlocked_status"`; return `ConflictError` if condition fails
  - Wire the resolver to the `unlockSubmission` mutation in the Amplify data schema
  - _Requirements: 4.1, 4.2, 4.7, 4.8, 6.2, 11.4_

- [x] 13. Implement Meta Agent Lambda handler and Disagreement Map computation
  - Create `amplify/functions/meta-agent/handler.ts` triggered by a DynamoDB Stream event on the `Submission` table (filter for status transition to `UNLOCKED`)
  - Fetch all three `AgentReview` records for the submission via AppSync with the meta-agent IAM role
  - Invoke Bedrock Claude 3 Sonnet with the meta-analysis system prompt and `submit_disagreement_map` tool schema
  - Validate the response schema; sort `lines` by `divergenceScore` descending before writing
  - Write the `DisagreementMap` record via AppSync; on timeout (60 s) write a `FAILED` status and log to CloudWatch
  - _Requirements: 5.1, 5.2, 5.3, 9.4, 11.6_

- [x] 14. Checkpoint — verify full backend pipeline end-to-end
  - Ensure all tests pass, ask the user if questions arise.
  - Manually submit a small code snippet via the AppSync console or a curl command and trace the full flow: Submission created → Dispatcher fires → three Agent reviews written → status reaches `READY_TO_UNLOCK` → unlock mutation → `onReveal` subscription event → Meta Agent fires → DisagreementMap written
  - Confirm CloudWatch logs for each Lambda contain structured JSON entries

- [x] 15. Set up React app entry point and Amplify client configuration
  - Create `src/main.tsx` with `Amplify.configure(outputs)` using the generated `amplify_outputs.json`
  - Create `src/App.tsx` with `AuthProvider` (Amplify Authenticator UI), React Router setup, and routes: `/submit`, `/review/:id`, `/sessions`
  - Create `src/pages/SubmissionPage.tsx`, `src/pages/ReviewPage.tsx`, `src/pages/SessionListPage.tsx` as empty route components
  - Add `index.html` and Vite config (`vite.config.ts`)
  - _Requirements: 8.1_

- [x] 16. Implement the Code Submission form (`SubmissionPage`)
  - Create `src/components/CodeInputPanel.tsx` containing a `PasteEditor` (textarea) and a `FileUploadDropzone`
  - `PasteEditor`: enforce 50,000-character limit with live counter; display error and block submit on overflow (_Requirements: 1.1, 1.5_)
  - `FileUploadDropzone`: validate file extension against the allowed list (`.js .ts .py .go .java .rb .rs .cpp .c .cs .php .swift`) and file size ≤ 1 MB; display descriptive errors; retain file selection on S3 upload failure (_Requirements: 1.2, 1.6, 1.7, 11.5_)
  - On valid submit: upload file to S3 via `uploadData` if file input, then call `createSubmission` mutation with `codeText` or `s3Key`, navigate to `/review/:id`
  - _Requirements: 1.3, 1.4_

- [x] 17. Implement real-time subscription hooks
  - Create `src/hooks/useReviewSubscriptions.ts` with three subscriptions as specified in the design: `onUpdateSubmission` for progress, `onCreate` on `AgentReview` for the reveal (React 18 automatic batching), `onCreate` on `DisagreementMap` for the map
  - Create `src/hooks/useSubmissionQuery.ts` for the initial data load: if `submission.unlocked` is already true on mount, fetch and display existing reviews and disagreement map immediately without waiting for a subscription event
  - _Requirements: 3.3, 4.3, 7.1, 7.3, 7.4_

- [x] 18. Implement the Review page — progress and unlock UI
  - Implement `AgentProgressBar` in `src/components/AgentProgressBar.tsx`: display `X of N agents finished` from `completedAgentCount / agentCount`; show `TIMED_OUT` and `FAILED` states via a warning banner (_Requirements: 3.1, 11.3_)
  - Implement `UnlockButton` in `src/components/UnlockButton.tsx`: visible and enabled only when `ctx.identity.username === submission.ownerId` AND `status === 'READY_TO_UNLOCK'`; calls `unlockSubmission` mutation; shows conflict-retry message on `ConflictError` (_Requirements: 4.1, 4.7, 11.4_)
  - _Requirements: 3.1, 4.1_

- [x] 19. Implement the simultaneous Agent Review reveal panel
  - Create `src/components/AgentReviewPanel.tsx` and `src/components/AgentReviewCard.tsx`
  - `AgentReviewPanel` is hidden until `unlocked === true`; on `Reveal_Event`, mount all three `AgentReviewCard` components simultaneously within a single React render flush using `React.startTransition` or `flushSync` to satisfy the single-animation-frame constraint
  - `AgentReviewCard`: display verdict chip (`APPROVE` / `REQUEST_CHANGES` / `NEEDS_DISCUSSION`), score (0–100), and line annotations list; handle `FAILED` / `TIMED_OUT` / `PARSE_ERROR` statuses with a clear error state
  - _Requirements: 4.3, 4.4, 4.6_

- [x] 20. Implement the Disagreement Map panel and inline code viewer
  - Create `src/components/DisagreementMapPanel.tsx` with a `CodeViewer` and `DisagreementLegend`
  - `CodeViewer`: render submitted code line-by-line; apply background highlight intensity proportional to `divergenceScore` (0.0 = no highlight, 1.0 = maximum intensity) for each line in `lineAnnotations`
  - `DisagreementLegend`: show a gradient legend explaining the highlight scale
  - Display retriable error notice when `DisagreementMap.status === 'FAILED'` with a retry button that re-invokes the Meta Agent
  - _Requirements: 5.2, 5.4, 5.7_

- [x] 21. Implement Session List page
  - Create `src/components/SubmissionCard.tsx` displaying submission metadata (status, language, timestamp, agent progress)
  - `SessionListPage` queries `listSubmissions` (Owner sees own; invited users see theirs) and renders a `SubmissionCard` grid with links to `/review/:id`
  - _Requirements: 6.3, 6.4_

- [x] 22. Checkpoint — full UI walkthrough in `ampx sandbox`
  - Ensure all tests pass, ask the user if questions arise.
  - Run the React dev server locally against the sandbox backend and manually walk through: sign up → submit code → watch agent progress → unlock → verify simultaneous reveal → verify disagreement map rendering → verify post-unlock reconnect shows revealed state

- [x] 23. Implement pure business logic modules extracted for testing
  - Create `src/lib/validation.ts` exporting `validateSubmissionInput(input)` — the pure validation function covering text length, file type, and file size rules
  - Create `src/lib/accessControl.ts` exporting `canReadAgentReview(caller, submission, agentRoles)` and `canUnlock(callerId, submission)` — pure predicates mirroring the authorization rules
  - Create `src/lib/disagreementCalculator.ts` exporting `computeDisagreementMap(reviews: AgentOutput[])` — deterministic pure function that computes line-level divergence scores and sorts them descending
  - Create `amplify/functions/shared/backoff.ts` (if not already present): export `exponentialBackoffMs(attempt: number): number`
  - Create `amplify/functions/shared/agentReviewParser.ts` exporting `parseBedrockResponse(raw: unknown): AgentOutput` with schema validation
  - _Requirements: 1.1, 1.2, 2.3, 2.7, 4.1, 5.2, 9.7, 11.1_

- [x] 24. Write property-based tests
  - [x] 24.1 Write property test for pre-unlock read denial (Property 1)
    - Use `fast-check` arbitraries for Cognito identity and AgentReview with `unlocked = false`
    - **Property 1: Pre-Unlock Read Denial**
    - **Validates: Requirements 2.3, 6.7**

  - [ ]* 24.2 Write property test for agent isolation invariant (Property 2)
    - For any two distinct agent roles A and B, verify `canReadAgentReview` returns `false` when A's identity tries to read B's review
    - **Property 2: Agent Isolation Invariant**
    - **Validates: Requirements 2.4, 2.7**

  - [ ]* 24.3 Write property test for submission input validation (Property 3)
    - Use `fc.string()`, `fc.integer()`, `fc.constantFrom(...)` arbitraries to generate edge-case inputs around the 50,000-char and 1 MB boundaries
    - **Property 3: Submission Input Validation**
    - **Validates: Requirements 1.1, 1.2, 1.5, 1.6, 1.7**

  - [ ]* 24.4 Write property test for dispatcher payload isolation (Property 4)
    - For any valid Submission, verify the constructed agent payload contains only `submissionId` and `codeContent` and no other fields
    - **Property 4: Dispatcher Payload Isolation**
    - **Validates: Requirements 2.2**

  - [ ]* 24.5 Write property test for unlock authorization guard (Property 5)
    - For any (callerId, submission) pair, verify `canUnlock` returns `true` iff `callerId === submission.ownerId` AND `submission.status === 'READY_TO_UNLOCK'`
    - **Property 5: Unlock Authorization Guard**
    - **Validates: Requirements 4.1, 4.7, 4.8, 6.2**

  - [ ]* 24.6 Write property test for post-unlock read access (Property 6)
    - For any Owner, invited TeamMember, or invited Observer of a Submission with `unlocked = true`, verify `canReadAgentReview` returns `true`
    - **Property 6: Post-Unlock Read Access**
    - **Validates: Requirements 4.5, 6.3, 6.4**

  - [ ]* 24.7 Write property test for disagreement accuracy invariant (Property 7)
    - Use `fc.array(fc.record(...))` to generate arbitrary sets of three AgentReview records; verify all diverging lines are included with score > 0.0 and all agreeing lines have score 0.0
    - **Property 7: Disagreement Accuracy Invariant**
    - **Validates: Requirements 5.2, 5.3, 5.5, 5.6**

  - [ ]* 24.8 Write property test for disagreement map sort order (Property 8)
    - For any DisagreementMap output from `computeDisagreementMap`, verify `lines[i].divergenceScore >= lines[i+1].divergenceScore` for all adjacent pairs
    - **Property 8: Disagreement Map Sort Order**
    - **Validates: Requirements 5.3**

  - [ ]* 24.9 Write property test for Bedrock response round-trip (Property 9)
    - Use `fc.record(...)` to generate valid AgentOutput objects; serialize to JSON and deserialize via `parseBedrockResponse`; assert structural equivalence
    - **Property 9: Bedrock Response Round-Trip**
    - **Validates: Requirements 9.7**

  - [ ]* 24.10 Write property test for exponential backoff calculator (Property 10)
    - Use `fc.integer({ min: 1, max: 20 })` to generate attempt numbers; assert `exponentialBackoffMs(n) === Math.min(1000 * 2 ** (n - 1), 32000)`
    - **Property 10: Exponential Backoff Calculator**
    - **Validates: Requirements 11.1**

- [x] 25. Write unit tests for form validation and UI logic
  - [x] 25.1 Write unit tests for `validateSubmissionInput`
    - Test: text at exactly 50,000 chars (accept), 50,001 chars (reject), each disallowed extension (reject), each allowed extension (accept), file at exactly 1 MB (accept), 1 MB + 1 byte (reject)
    - _Requirements: 1.1, 1.2, 1.5, 1.6, 1.7_

  - [ ]* 25.2 Write unit tests for agent progress counter logic
    - Test: `completedAgentCount` increments correctly; `TIMED_OUT` reviews count toward finished total; status transitions to `READY_TO_UNLOCK` exactly when all agents complete
    - _Requirements: 3.1, 3.2, 3.4_

  - [ ]* 25.3 Write unit tests for disagreement map highlight intensity mapping
    - Test: `divergenceScore = 0.0` maps to no highlight; `1.0` maps to maximum intensity; intermediate values interpolate linearly
    - _Requirements: 5.4_

  - [ ]* 25.4 Write unit tests for error banner rendering
    - Test: banner shown when at least one review is `FAILED` or `TIMED_OUT`; banner absent when all reviews are `COMPLETE`
    - _Requirements: 11.3_

  - [ ]* 25.5 Write unit tests for post-unlock reconnect logic
    - Test: `useSubmissionQuery` immediately loads and displays existing reviews when `submission.unlocked === true` on mount
    - _Requirements: 7.3_

- [x] 26. Checkpoint — ensure all tests pass
  - Run `vitest --run` and confirm all property tests and unit tests pass with zero failures, ask the user if questions arise.

- [-] 27. Configure Amplify Hosting and production deployment
  - Configure `amplify.yml` or `amplify/backend.ts` for Amplify Hosting with the React build output directory
  - Run `ampx pipeline-deploy` and confirm the app is accessible at a public HTTPS URL
  - Verify the full blind review flow works in the hosted environment
  - _Requirements: 10.3, 8.6_

- [ ] 28. Write README and add hackathon attribution
  - Create `README.md` covering: application overview, all required environment variables, AWS prerequisites (Bedrock model access, region), exact commands to run `ampx sandbox` and start the frontend dev server, and a note on estimated monthly cost
  - Add visible in-app attribution confirming use of the Amplify Skill in the AWS Agent Toolkit (Kiro) during development (e.g., footer or About page)
  - Confirm the repository is public on GitHub
  - _Requirements: 10.1, 10.2, 10.6_

- [ ] 29. Final checkpoint — submission-ready verification
  - Ensure all tests pass, ask the user if questions arise.
  - Verify: public HTTPS URL is live, README covers all required content, `#workplace-efficiency` tag is set, all source code and content is original work
  - _Requirements: 10.1, 10.2, 10.3, 10.7, 10.8_

## Notes

- Tasks marked with `*` are optional and can be skipped for a faster MVP — the core blind review guarantee does not depend on them
- Property tests in task 24 target pure logic modules created in task 23; run them with `vitest --run`
- Checkpoints at tasks 7, 14, 22, 26, and 29 are gate-keepers — do not skip them under time pressure, they catch integration issues early
- Task 23 (extracting pure logic modules) is a prerequisite for all property and unit tests; it must come before task 24 and 25
- The Meta Agent (task 13) can be developed in parallel with the frontend tasks (15–21) once the backend pipeline in task 14 is verified
- Hackathon deliverables (Demo Video, Article) are out of scope for a coding agent; see Requirements 10.4 and 10.5

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1"] },
    { "id": 1, "tasks": ["2", "3", "4"] },
    { "id": 2, "tasks": ["5"] },
    { "id": 3, "tasks": ["6"] },
    { "id": 4, "tasks": ["7"] },
    { "id": 5, "tasks": ["8", "9"] },
    { "id": 6, "tasks": ["10", "11"] },
    { "id": 7, "tasks": ["12"] },
    { "id": 8, "tasks": ["13"] },
    { "id": 9, "tasks": ["14"] },
    { "id": 10, "tasks": ["15"] },
    { "id": 11, "tasks": ["16", "17"] },
    { "id": 12, "tasks": ["18", "19", "20", "21"] },
    { "id": 13, "tasks": ["22"] },
    { "id": 14, "tasks": ["23"] },
    { "id": 15, "tasks": ["24.1", "25.1"] },
    { "id": 16, "tasks": ["24.2", "24.3", "24.4", "24.5", "24.6", "24.7", "24.8", "24.9", "24.10", "25.2", "25.3", "25.4", "25.5"] },
    { "id": 17, "tasks": ["26"] },
    { "id": 18, "tasks": ["27"] },
    { "id": 19, "tasks": ["28"] },
    { "id": 20, "tasks": ["29"] }
  ]
}
```
