/**
 * Dispatcher Lambda.
 *
 * Triggered by the Submission DynamoDB stream. For every INSERT with
 * status PENDING it:
 *   1. resolves the code content (inline text or S3 object),
 *   2. fans out to the three agent Lambdas concurrently (async invoke),
 *   3. sets Submission.status = IN_REVIEW through AppSync (SigV4 signed).
 *
 * Agents receive only { submissionId, codeContent, agentRole } (Req 2.2).
 *
 * Requirements: 2.1, 2.2, 2.6, 8.6, 11.6
 */
import type { Context, DynamoDBStreamEvent, DynamoDBRecord } from 'aws-lambda';
import { request } from 'node:https';
import { LambdaClient, InvokeCommand } from '@aws-sdk/client-lambda';
import { S3Client, GetObjectCommand } from '@aws-sdk/client-s3';
import { unmarshall } from '@aws-sdk/util-dynamodb';
import type { AttributeValue } from '@aws-sdk/client-dynamodb';
import { defaultProvider } from '@aws-sdk/credential-provider-node';
import { SignatureV4 } from '@smithy/signature-v4';
import { HttpRequest } from '@smithy/protocol-http';
import { Sha256 } from '@aws-crypto/sha256-js';

import { buildAgentPayload, type AgentRole } from '../shared/agentPayload';
export type { AgentRole, AgentPayload as AgentInput } from '../shared/agentPayload';

const lambdaClient = new LambdaClient({});
const s3Client = new S3Client({});

const UPDATE_STATUS_MUTATION = /* GraphQL */ `
  mutation UpdateSubmissionStatus($input: UpdateSubmissionInput!) {
    updateSubmission(input: $input) {
      id
      status
    }
  }
`;

// ─── Logging ────────────────────────────────────────────────────────────────

function logError(
  requestId: string,
  submissionId: string,
  err: unknown,
  extra: Record<string, unknown> = {},
): void {
  const e = err instanceof Error ? err : new Error(String(err));
  console.error(
    JSON.stringify({
      timestamp: new Date().toISOString(),
      level: 'ERROR',
      requestId,
      submissionId,
      errorType: e.name,
      errorMessage: e.message,
      ...extra,
    }),
  );
}

// ─── Helpers ────────────────────────────────────────────────────────────────

async function resolveCodeContent(submission: Record<string, unknown>): Promise<string> {
  const codeText = submission['codeText'];
  if (typeof codeText === 'string' && codeText.length > 0) return codeText;

  const s3Key = submission['s3Key'];
  if (typeof s3Key !== 'string' || s3Key.length === 0) {
    throw new Error('Submission has neither codeText nor s3Key');
  }
  const bucket = process.env['STORAGE_BUCKET_NAME'];
  if (!bucket) throw new Error('STORAGE_BUCKET_NAME is not configured');

  const res = await s3Client.send(new GetObjectCommand({ Bucket: bucket, Key: s3Key }));
  if (!res.Body) throw new Error(`S3 object ${s3Key} has no body`);
  return res.Body.transformToString('utf-8');
}

async function updateSubmissionStatus(submissionId: string, status: string): Promise<void> {
  const endpoint = process.env['AMPLIFY_DATA_GRAPHQL_ENDPOINT'];
  if (!endpoint) throw new Error('AMPLIFY_DATA_GRAPHQL_ENDPOINT is not configured');
  const region = process.env['AWS_REGION'] ?? 'us-east-1';
  const url = new URL(endpoint);

  const body = JSON.stringify({
    query: UPDATE_STATUS_MUTATION,
    variables: { input: { id: submissionId, status } },
  });

  const signer = new SignatureV4({
    service: 'appsync',
    region,
    credentials: defaultProvider(),
    sha256: Sha256,
  });

  const signed = await signer.sign(
    new HttpRequest({
      method: 'POST',
      protocol: url.protocol,
      hostname: url.hostname,
      path: url.pathname,
      headers: {
        'content-type': 'application/json',
        host: url.hostname,
      },
      body,
    }),
  );

  const responseText = await new Promise<string>((resolve, reject) => {
    const req = request(
      {
        method: signed.method,
        hostname: signed.hostname,
        path: signed.path,
        headers: signed.headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf-8');
          if (!res.statusCode || res.statusCode < 200 || res.statusCode >= 300) {
            reject(new Error(`AppSync HTTP ${res.statusCode}: ${text}`));
          } else {
            resolve(text);
          }
        });
      },
    );
    req.on('error', reject);
    req.write(body);
    req.end();
  });

  const parsed = JSON.parse(responseText) as { errors?: Array<{ message: string }> };
  if (parsed.errors && parsed.errors.length > 0) {
    throw new Error(`AppSync errors: ${parsed.errors.map((e) => e.message).join('; ')}`);
  }
}

// ─── Per-record processing ──────────────────────────────────────────────────

async function processRecord(record: DynamoDBRecord, requestId: string): Promise<void> {
  if (record.eventName !== 'INSERT') return;
  const newImage = record.dynamodb?.NewImage;
  if (!newImage) return;

  const submission = unmarshall(newImage as unknown as Record<string, AttributeValue>);
  if (submission['status'] !== 'PENDING') return;

  const submissionId = String(submission['id'] ?? '');

  let codeContent: string;
  try {
    codeContent = await resolveCodeContent(submission);
  } catch (err) {
    logError(requestId, submissionId, err, { stage: 'resolveCodeContent' });
    return;
  }

  const targets: Array<{ agentRole: AgentRole; functionName: string | undefined }> = [
    { agentRole: 'SECURITY', functionName: process.env['SECURITY_AGENT_FN'] },
    { agentRole: 'PERFORMANCE', functionName: process.env['PERFORMANCE_AGENT_FN'] },
    { agentRole: 'READABILITY', functionName: process.env['READABILITY_AGENT_FN'] },
  ];

  // Agents run concurrently and in isolation; each gets only its own payload.
  const results = await Promise.allSettled(
    targets.map(async ({ agentRole, functionName }) => {
      if (!functionName) throw new Error(`Function name for ${agentRole} agent is not configured`);
      const payload = buildAgentPayload({ id: submissionId }, codeContent, agentRole);
      await lambdaClient.send(
        new InvokeCommand({
          FunctionName: functionName,
          InvocationType: 'Event',
          Payload: new TextEncoder().encode(JSON.stringify(payload)),
        }),
      );
    }),
  );

  let dispatched = 0;
  results.forEach((result, i) => {
    if (result.status === 'fulfilled') {
      dispatched++;
    } else {
      logError(requestId, submissionId, result.reason, {
        stage: 'invokeAgent',
        agentRole: targets[i]?.agentRole,
      });
    }
  });

  if (dispatched === 0) return;

  try {
    await updateSubmissionStatus(submissionId, 'IN_REVIEW');
  } catch (err) {
    logError(requestId, submissionId, err, { stage: 'updateSubmissionStatus' });
  }
}

// ─── Handler ────────────────────────────────────────────────────────────────

export const handler = async (event: DynamoDBStreamEvent, context: Context): Promise<void> => {
  const requestId = context.awsRequestId;
  for (const record of event.Records) {
    try {
      await processRecord(record, requestId);
    } catch (err) {
      logError(requestId, '', err, { stage: 'processRecord' });
    }
  }
};
