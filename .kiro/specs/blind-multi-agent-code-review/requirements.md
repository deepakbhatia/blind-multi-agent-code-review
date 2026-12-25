# Requirements Document

## Introduction

Blind Multi-Agent Code Review is a web application that submits code to multiple independent AI agents (via Amazon Bedrock) for concurrent, isolated review. No agent sees another agent's output, and the submitter cannot view any results until the review is explicitly unlocked. At the unlock moment, all agent verdicts appear simultaneously across every connected client. Amazon Bedrock then performs a meta-analysis that identifies lines where the agents disagreed, surfacing those as the highest-uncertainty areas for human attention.

The application is built on AWS Amplify Gen 2 (TypeScript data model, authorization rules), Amazon Cognito, AppSync, DynamoDB, Lambda, Bedrock, and S3. It is submitted to the AWS Amplify Hackathon under the **#workplace-efficiency** category and must satisfy all associated judging and submission criteria.

## Glossary

- **Submission**: A code artifact (pasted text or uploaded file) created by an Owner and stored in DynamoDB/S3.
- **Owner**: The Cognito-authenticated user who created a Submission and holds exclusive unlock authority.
- **Team_Member**: A Cognito-authenticated user invited to observe a Submission's review session.
- **Observer**: A read-only Cognito-authenticated user who can watch the reveal in real time but cannot interact.
- **Agent**: A Bedrock-backed Lambda job that independently reviews a Submission and writes an Agent_Review.
- **Agent_Review**: The structured output (verdict, score, line annotations) produced by one Agent for one Submission. Invisible to all human roles until the Submission is unlocked.
- **Unlock**: The state transition that makes all Agent_Reviews for a Submission simultaneously readable.
- **Disagreement_Map**: A line-level report produced by a Bedrock meta-analysis Agent identifying lines where Agent verdicts diverged, ranked by divergence magnitude.
- **Reveal_Event**: The AppSync real-time subscription event broadcast to all connected clients at the moment of Unlock.
- **Review_Session**: The period between Submission creation and Unlock, during which Agent_Reviews accumulate privately.
- **Meta_Agent**: The Bedrock invocation that reads all Agent_Reviews after Unlock and produces the Disagreement_Map.
- **Dispatcher**: The Lambda function that fans out Agent jobs after a Submission is created.
- **Amplify_Skill**: The Amplify skill in the AWS Agent Toolkit (Kiro) used to scaffold and deploy the application.

---

## Requirements

### Requirement 1: Code Submission

**User Story:** As an Owner, I want to submit code for review by pasting text or uploading a file, so that I can receive independent AI analysis without biasing any agent.

#### Acceptance Criteria

1. THE Submission_Form SHALL accept code input as pasted plain text up to 50,000 characters.
2. THE Submission_Form SHALL accept code input as a file upload of types `.js`, `.ts`, `.py`, `.go`, `.java`, `.rb`, `.rs`, `.cpp`, `.c`, `.cs`, `.php`, or `.swift`, each up to 1 MB in size.
3. WHEN a file is uploaded, THE Amplify_Storage SHALL store the file in S3 and record the S3 object key on the Submission record.
4. WHEN the Owner submits code, THE System SHALL create a Submission record in DynamoDB with status `PENDING` and associate it with the Owner's Cognito identity.
5. IF the pasted text exceeds 50,000 characters, THEN THE Submission_Form SHALL display an error message and prevent submission.
6. IF the uploaded file exceeds 1 MB, THEN THE Submission_Form SHALL display an error message and prevent submission.
7. IF the uploaded file type is not in the allowed list, THEN THE Submission_Form SHALL display an error message listing the allowed types and prevent submission.

---

### Requirement 2: Agent Isolation (Blind Review)

**User Story:** As an Owner, I want each AI agent to review my code without seeing any other agent's output, so that the reviews are genuinely independent and not anchored to each other.

#### Acceptance Criteria

1. WHEN a Submission record is created with status `PENDING`, THE Dispatcher SHALL invoke one Lambda job per configured Agent concurrently.
2. THE Dispatcher SHALL pass each Agent job only the Submission identifier and the code content — no other Agent_Review data.
3. WHILE a Review_Session is active, THE AppSync_Authorization SHALL enforce that Agent_Review records are readable only by the Lambda execution role that wrote them and not by any human Cognito identity.
4. WHILE a Review_Session is active, THE AppSync_Authorization SHALL enforce that no Agent Lambda job can read Agent_Review records written by any other Agent Lambda job.
5. WHEN an Agent job completes, THE Agent SHALL write exactly one Agent_Review record to DynamoDB containing a verdict (`APPROVE` / `REQUEST_CHANGES` / `NEEDS_DISCUSSION`), an overall score (integer 0–100), and line-level annotations.
6. THE System SHALL update the Submission status to `IN_REVIEW` after all Agent jobs have been dispatched.
7. FOR ALL pairs of Agent Lambda jobs processing the same Submission, the AppSync authorization policy SHALL prevent either job from querying the other's Agent_Review record (agent isolation invariant).

---

### Requirement 3: Review Progress Visibility

**User Story:** As an Owner or Team_Member, I want to see how many agents have finished reviewing without seeing their verdicts, so that I know when it is safe to unlock.

#### Acceptance Criteria

1. WHILE a Review_Session is active, THE Dashboard SHALL display the count of completed Agent_Reviews as `X of N agents finished` without revealing verdict or score data.
2. WHEN all N Agent_Reviews for a Submission are written, THE System SHALL update the Submission status to `READY_TO_UNLOCK`.
3. WHEN the Submission status changes to `READY_TO_UNLOCK`, THE AppSync_Subscription SHALL push a status-update event to all connected clients holding the Submission identifier.
4. IF an Agent job fails to complete within 120 seconds, THEN THE System SHALL mark that Agent_Review as `TIMED_OUT` and count it toward the finished total.

---

### Requirement 4: Unlock and Simultaneous Reveal

**User Story:** As an Owner, I want to unlock the review so that all agent verdicts appear at the same instant for everyone watching, so that no participant can gain an informational advantage.

#### Acceptance Criteria

1. THE Unlock_Button SHALL be visible and enabled only to the Owner of the Submission.
2. WHEN the Owner triggers an Unlock, THE AppSync_Authorization SHALL atomically transition the Submission's `unlocked` field from `false` to `true` in a single DynamoDB conditional write.
3. WHEN `unlocked` transitions to `true`, THE AppSync_Subscription SHALL broadcast a Reveal_Event containing all Agent_Review records to every connected client subscribed to that Submission.
4. WHEN a client receives a Reveal_Event, THE Review_UI SHALL render all Agent_Review cards simultaneously within a single animation frame.
5. AFTER the Submission is unlocked, THE AppSync_Authorization SHALL permit any authenticated Cognito identity with access to the Submission to read all Agent_Review records.
6. FOR ALL connected clients at the moment of Unlock, the time between the Reveal_Event being broadcast and each client rendering all verdicts SHALL differ only by network propagation delay (unlock atomicity invariant).
7. IF the Owner attempts to unlock a Submission whose status is not `READY_TO_UNLOCK`, THEN THE System SHALL reject the request and return an explanatory error message.
8. IF a non-Owner Cognito identity calls the unlock mutation, THEN THE AppSync_Authorization SHALL reject the request with a 403 response.

---

### Requirement 5: Disagreement Map

**User Story:** As an Owner or Team_Member, I want to see which lines the agents disagreed on most, so that I can focus human review effort on the highest-uncertainty areas.

#### Acceptance Criteria

1. WHEN a Submission is unlocked, THE Dispatcher SHALL invoke the Meta_Agent with all Agent_Review records for that Submission.
2. THE Meta_Agent SHALL produce a Disagreement_Map that lists every line number where at least two agents produced differing annotations, together with a divergence score (float 0.0–1.0) for each such line.
3. THE Disagreement_Map SHALL rank lines in descending order of divergence score.
4. WHEN the Meta_Agent completes, THE Review_UI SHALL render the Disagreement_Map as an inline code viewer with line-level highlighting, where highlight intensity corresponds to divergence score.
5. FOR ALL line numbers L where Agent A annotated a concern and Agent B did not, the Disagreement_Map SHALL include L with a non-zero divergence score (disagreement accuracy invariant).
6. FOR ALL line numbers L where all agents produced identical annotations, the Disagreement_Map SHALL assign L a divergence score of 0.0.
7. IF the Meta_Agent fails to complete within 60 seconds, THEN THE System SHALL display the raw Agent_Review cards without a Disagreement_Map and show a retriable error notice.

---

### Requirement 6: Role-Based Access Control

**User Story:** As a system administrator, I want Cognito roles to enforce what each user type can do, so that the blind review guarantee holds server-side rather than only in the UI.

#### Acceptance Criteria

1. THE Cognito_Auth SHALL define three user groups: `Owner`, `TeamMember`, and `Observer`.
2. THE AppSync_Authorization SHALL enforce that only the Owner of a Submission can call the unlock mutation on that Submission.
3. THE AppSync_Authorization SHALL enforce that Team_Members can read Submission metadata and, after unlock, Agent_Review records for Submissions they are associated with.
4. THE AppSync_Authorization SHALL enforce that Observers can read Submission metadata and, after unlock, Agent_Review records for Submissions they are associated with, but cannot call any mutation.
5. THE AppSync_Authorization SHALL enforce that unauthenticated requests cannot read any Submission, Agent_Review, or Disagreement_Map record.
6. WHEN an unauthorized mutation is attempted, THE AppSync_Authorization SHALL return a GraphQL error with code `UNAUTHORIZED` without leaking record contents.
7. FOR ALL Agent_Review records where the parent Submission has `unlocked = false`, THE AppSync_Authorization SHALL return null for any read by a human Cognito identity regardless of group membership (pre-unlock read denial invariant).

---

### Requirement 7: Real-Time Multi-Client Synchronization

**User Story:** As a Team_Member or Observer, I want the review reveal to appear on my screen at the same time as everyone else's, so that the reveal feels like a live shared moment.

#### Acceptance Criteria

1. THE AppSync_Subscription SHALL allow any authenticated client with access to a Submission to subscribe to Reveal_Events for that Submission.
2. WHEN the Owner triggers an Unlock, THE AppSync_Subscription SHALL deliver the Reveal_Event to all subscribed clients within 2 seconds under normal network conditions.
3. IF a client connects after the Unlock has occurred, THE Review_UI SHALL immediately display the already-revealed Agent_Review records and Disagreement_Map without requiring a new Unlock.
4. WHILE a Review_Session is active, THE AppSync_Subscription SHALL deliver status-update events (agent completion count) to all subscribed clients within 5 seconds of the status change.

---

### Requirement 8: Amplify Gen 2 Data Model and Infrastructure

**User Story:** As a developer, I want the full application backend defined as TypeScript code using Amplify Gen 2, so that the infrastructure is reproducible, version-controlled, and deployable with a single command.

#### Acceptance Criteria

1. THE Amplify_Backend SHALL define all DynamoDB tables (Submission, Agent_Review, Disagreement_Map) as Amplify Gen 2 TypeScript data models with explicit authorization rules.
2. THE Amplify_Backend SHALL define all Lambda functions (Dispatcher, Agent jobs, Meta_Agent) as Amplify Gen 2 function resources.
3. THE Amplify_Backend SHALL define the S3 bucket for file uploads as an Amplify Storage resource with per-owner access controls.
4. THE Amplify_Backend SHALL define the Cognito User Pool and groups as an Amplify Auth resource.
5. WHEN `ampx sandbox` is executed in the repository root, THE Amplify_Backend SHALL provision a fully functional development environment within the AWS free tier limits.
6. WHEN `ampx pipeline-deploy` is executed, THE Amplify_Backend SHALL deploy the application to Amplify Hosting and produce a publicly accessible HTTPS URL.

---

### Requirement 9: Bedrock Agent Integration

**User Story:** As a developer, I want each review agent backed by a distinct Amazon Bedrock model and system prompt, so that each agent brings a different analytical perspective.

#### Acceptance Criteria

1. THE Security_Agent SHALL use a Bedrock model invocation with a system prompt focused on identifying security vulnerabilities, injection risks, and insecure patterns.
2. THE Performance_Agent SHALL use a Bedrock model invocation with a system prompt focused on algorithmic complexity, memory usage, and runtime bottlenecks.
3. THE Readability_Agent SHALL use a Bedrock model invocation with a system prompt focused on naming clarity, comment quality, cyclomatic complexity, and maintainability.
4. THE Meta_Agent SHALL use a Bedrock model invocation that receives all three Agent_Reviews as input and produces the Disagreement_Map as structured JSON.
5. WHEN a Bedrock invocation returns a non-200 response, THE Agent_Lambda SHALL retry the invocation up to two additional times with exponential backoff before writing a `TIMED_OUT` Agent_Review.
6. THE Agent_Lambda SHALL parse Bedrock response JSON into an Agent_Review record; IF the response does not conform to the expected schema, THEN THE Agent_Lambda SHALL log the raw response to CloudWatch and write a `PARSE_ERROR` Agent_Review.
7. FOR ALL valid Agent_Review records produced by any Agent, parsing the Bedrock response JSON then serializing it back to JSON then parsing again SHALL produce an equivalent Agent_Review record (round-trip property).

---

### Requirement 10: Hackathon Submission Deliverables

**User Story:** As the submission author, I want all hackathon deliverables to be built into the development workflow, so that the submission is complete and competitive across all four judging dimensions.

#### Acceptance Criteria

1. THE Repository SHALL be a public GitHub repository containing all application source code, Amplify Gen 2 backend definitions, and a README that enables a new contributor to clone, install, configure, and run the application locally.
2. THE README SHALL document all required environment variables, AWS prerequisites, and the exact commands to run `ampx sandbox` and start the frontend development server.
3. THE Application SHALL be deployed to Amplify Hosting and accessible at a public HTTPS URL at the time of submission.
4. THE Demo_Video SHALL be a recording under 3 minutes in length demonstrating the blind submission flow, the agent progress indicator, the unlock reveal moment, and the Disagreement_Map rendering.
5. THE Article SHALL be a minimum of 500 words covering: an overview of the application, the problem of AI review anchoring it solves, an unexpected insight encountered during the build, a community resource or tip that helped, lessons learned, and an estimated monthly cost to run the application.
6. THE Application SHALL include visible attribution confirming use of the Amplify Skill in the AWS Agent Toolkit (Kiro) during development, as required by the hackathon submission checklist.
7. THE Submission SHALL be tagged with the category `#workplace-efficiency`.
8. THE Application source code and all associated article and video content SHALL be original work not previously published.

---

### Requirement 11: Error Handling and Resilience

**User Story:** As a developer, I want the application to handle failures gracefully and keep users informed, so that a single agent timeout or Bedrock throttle does not break the entire review session.

#### Acceptance Criteria

1. IF a Bedrock invocation is throttled, THEN THE Agent_Lambda SHALL apply exponential backoff starting at 1 second, doubling up to a maximum of 32 seconds, before retrying.
2. IF an Agent job fails after all retries, THEN THE System SHALL mark the Agent_Review as `FAILED` and continue processing the remaining agents.
3. WHEN at least one Agent_Review has status `FAILED` or `TIMED_OUT`, THE Review_UI SHALL display a warning banner identifying which agent failed before the Owner initiates Unlock.
4. IF the DynamoDB conditional write for Unlock fails due to a concurrent update, THEN THE System SHALL return a conflict error and instruct the client to refresh before retrying.
5. IF the S3 upload for a file submission fails, THEN THE Submission_Form SHALL display an error message and retain the user's file selection so the user can retry without re-selecting the file.
6. THE System SHALL log all Lambda execution errors, Bedrock invocation failures, and AppSync authorization rejections to Amazon CloudWatch with structured JSON log entries containing a request identifier, timestamp, error type, and error message.
