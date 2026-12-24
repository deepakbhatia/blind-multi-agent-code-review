import https from 'node:https';
import { URL } from 'node:url';
import { Sha256 } from '@aws-crypto/sha256-js';
import { defaultProvider } from '@aws-sdk/credential-provider-node';
import { HttpRequest } from '@aws-sdk/protocol-http';
import { SignatureV4 } from '@aws-sdk/signature-v4';
import { nextProgress } from './progress';

export interface AgentReviewInput {
  submissionId: string;
  agentRole: 'SECURITY' | 'PERFORMANCE' | 'READABILITY';
  status: 'COMPLETE' | 'TIMED_OUT' | 'FAILED' | 'PARSE_ERROR';
  verdict?: 'APPROVE' | 'REQUEST_CHANGES' | 'NEEDS_DISCUSSION';
  score?: number;
  annotations?: unknown;
}

interface GraphQLResponse<T> {
  data?: T;
  errors?: Array<{ message: string; errorType?: string }>;
}

const MAX_INCREMENT_ATTEMPTS = 5;

/** Execute a SigV4 (IAM) signed GraphQL request against AppSync. */
async function graphqlRequest<T>(
  query: string,
  variables: Record<string, unknown>,
): Promise<GraphQLResponse<T>> {
  const endpoint = process.env.AMPLIFY_DATA_GRAPHQL_ENDPOINT;
  if (!endpoint) {
    throw new Error('AMPLIFY_DATA_GRAPHQL_ENDPOINT is not set');
  }
  const url = new URL(endpoint);
  const region = process.env.AWS_REGION ?? 'us-east-1';
  const body = JSON.stringify({ query, variables });

  const signer = new SignatureV4({
    credentials: defaultProvider(),
    region,
    service: 'appsync',
    sha256: Sha256,
  });

  const signed = await signer.sign(
    new HttpRequest({
      method: 'POST',
      protocol: url.protocol,
      hostname: url.hostname,
      path: url.pathname,
      headers: {
        'Content-Type': 'application/json',
        host: url.hostname,
      },
      body,
    }),
  );

  return new Promise<GraphQLResponse<T>>((resolve, reject) => {
    const req = https.request(
      {
        method: 'POST',
        hostname: url.hostname,
        path: url.pathname,
        headers: signed.headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          if (!res.statusCode || res.statusCode < 200 || res.statusCode >= 300) {
            reject(new Error(`AppSync HTTP ${res.statusCode}: ${text}`));
            return;
          }
          try {
            resolve(JSON.parse(text) as GraphQLResponse<T>);
          } catch (err) {
            reject(err);
          }
        });
      },
    );
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

function assertNoErrors(res: GraphQLResponse<unknown>): void {
  if (res.errors && res.errors.length > 0) {
    throw new Error(`AppSync error: ${res.errors.map((e) => e.message).join('; ')}`);
  }
}

const CREATE_AGENT_REVIEW = /* GraphQL */ `
  mutation CreateAgentReview($input: CreateAgentReviewInput!) {
    createAgentReview(input: $input) {
      id
    }
  }
`;

/** Persist one agent's review via the `createAgentReview` mutation. */
export async function writeAgentReview(review: AgentReviewInput): Promise<void> {
  const input: Record<string, unknown> = {
    submissionId: review.submissionId,
    agentRole: review.agentRole,
    status: review.status,
  };
  if (review.verdict !== undefined) input.verdict = review.verdict;
  if (review.score !== undefined) input.score = review.score;
  if (review.annotations !== undefined) {
    // AWSJSON scalar expects a JSON string.
    input.annotations = JSON.stringify(review.annotations);
  }
  assertNoErrors(await graphqlRequest(CREATE_AGENT_REVIEW, { input }));
}

export interface StoredAgentReview {
  agentRole: 'SECURITY' | 'PERFORMANCE' | 'READABILITY';
  status: 'PENDING' | 'COMPLETE' | 'TIMED_OUT' | 'FAILED' | 'PARSE_ERROR';
  verdict?: string | null;
  score?: number | null;
  /** Parsed annotations (AWSJSON string decoded), or null. */
  annotations: unknown;
}

const LIST_AGENT_REVIEWS = /* GraphQL */ `
  query ListAgentReviews($filter: ModelAgentReviewFilterInput, $nextToken: String) {
    listAgentReviews(filter: $filter, limit: 100, nextToken: $nextToken) {
      items {
        agentRole
        status
        verdict
        score
        annotations
      }
      nextToken
    }
  }
`;

/** Fetch every AgentReview for a submission (IAM-signed). */
export async function listAgentReviewsForSubmission(
  submissionId: string,
): Promise<StoredAgentReview[]> {
  const out: StoredAgentReview[] = [];
  let nextToken: string | null = null;
  do {
    const res: GraphQLResponse<{
      listAgentReviews: {
        items: Array<Omit<StoredAgentReview, 'annotations'> & { annotations?: unknown }>;
        nextToken: string | null;
      };
    }> = await graphqlRequest(LIST_AGENT_REVIEWS, {
      filter: { submissionId: { eq: submissionId } },
      nextToken,
    });
    assertNoErrors(res);
    const page = res.data?.listAgentReviews;
    for (const item of page?.items ?? []) {
      let annotations: unknown = item.annotations ?? null;
      if (typeof annotations === 'string') {
        try {
          annotations = JSON.parse(annotations);
        } catch {
          annotations = null;
        }
      }
      out.push({ ...item, annotations });
    }
    nextToken = page?.nextToken ?? null;
  } while (nextToken);
  return out;
}

export interface DisagreementMapInput {
  submissionId: string;
  status: 'COMPLETE' | 'FAILED';
  lineAnnotations: unknown[];
}

const CREATE_DISAGREEMENT_MAP = /* GraphQL */ `
  mutation CreateDisagreementMap($input: CreateDisagreementMapInput!) {
    createDisagreementMap(input: $input) {
      id
    }
  }
`;

/** Persist the disagreement map via the `createDisagreementMap` mutation. */
export async function createDisagreementMap(map: DisagreementMapInput): Promise<void> {
  const input = {
    submissionId: map.submissionId,
    status: map.status,
    // AWSJSON scalar expects a JSON string.
    lineAnnotations: JSON.stringify(map.lineAnnotations),
  };
  assertNoErrors(await graphqlRequest(CREATE_DISAGREEMENT_MAP, { input }));
}

const GET_SUBMISSION_COUNT = /* GraphQL */ `
  query GetSubmission($id: ID!) {
    getSubmission(id: $id) {
      id
      completedAgentCount
    }
  }
`;

const UPDATE_SUBMISSION_COUNT = /* GraphQL */ `
  mutation UpdateSubmission(
    $input: UpdateSubmissionInput!
    $condition: ModelSubmissionConditionInput
  ) {
    updateSubmission(input: $input, condition: $condition) {
      id
      completedAgentCount
      status
    }
  }
`;

/**
 * Increment `completedAgentCount` and move the submission to
 * `READY_TO_UNLOCK` once the count reaches `totalAgentCount`.
 *
 * Concurrent agents race on this counter, so the update is guarded by a
 * condition on the previously read count and retried on conflict.
 */
export async function incrementCompletedCount(
  submissionId: string,
  totalAgentCount: number,
): Promise<void> {
  for (let attempt = 1; attempt <= MAX_INCREMENT_ATTEMPTS; attempt++) {
    const getRes = await graphqlRequest<{
      getSubmission: { completedAgentCount: number | null } | null;
    }>(GET_SUBMISSION_COUNT, { id: submissionId });
    assertNoErrors(getRes);

    const submission = getRes.data?.getSubmission;
    if (!submission) {
      throw new Error(`Submission ${submissionId} not found`);
    }

    const current = submission.completedAgentCount ?? 0;
    const next = nextProgress(current, totalAgentCount);
    const input: Record<string, unknown> = {
      id: submissionId,
      completedAgentCount: next.completedAgentCount,
    };
    // Status changes only on completion, in the same update as the count.
    if (next.status === 'READY_TO_UNLOCK') input.status = next.status;

    const condition =
      current === 0
        ? { or: [{ completedAgentCount: { eq: 0 } }, { completedAgentCount: { attributeExists: false } }] }
        : { completedAgentCount: { eq: current } };

    const updateRes = await graphqlRequest(UPDATE_SUBMISSION_COUNT, { input, condition });
    if (!updateRes.errors || updateRes.errors.length === 0) return;

    const conflict = updateRes.errors.some(
      (e) => e.errorType?.includes('ConditionalCheckFailed') ?? false,
    );
    if (!conflict || attempt === MAX_INCREMENT_ATTEMPTS) {
      assertNoErrors(updateRes);
    }
    // Conflict: another agent incremented first; re-read and retry.
  }
}
