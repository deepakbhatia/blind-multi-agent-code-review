import { ConverseCommand } from '@aws-sdk/client-bedrock-runtime';
import type { DocumentType } from '@smithy/types';
import { computeDisagreementMap, type DisagreementEntry } from '../../../src/lib/disagreementCalculator';
import {
  createDisagreementMap,
  listAgentReviewsForSubmission,
  type StoredAgentReview,
} from '../shared/appSyncClient';
import type { Annotation } from '../shared/agentReviewParser';
import { bedrockClient } from '../shared/bedrockClient';
import { logError } from '../shared/logger';

const MODEL_ID = process.env.META_MODEL_ID ?? 'us.amazon.nova-pro-v1:0';
const BUDGET_MS = 60_000;

const SYSTEM_PROMPT =
  'You are a meta-analysis agent. You receive three independent code reviews (security, performance, ' +
  'readability) of the same code. For every line that any reviewer annotated, report how much the ' +
  'reviewers disagree: divergenceScore 0.0 means all annotated identically, up to 1.0 for maximum ' +
  'divergence. A line annotated by some reviewers but skipped by others, or annotated with different ' +
  'severity or comment, must score above 0.0. List the roles that annotated and skipped each line. ' +
  'Call submit_disagreement_map with your result.';

const DISAGREEMENT_TOOL_NAME = 'submit_disagreement_map';

const DISAGREEMENT_INPUT_SCHEMA = {
    type: 'object',
    properties: {
      lines: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            lineNumber: { type: 'integer' },
            divergenceScore: { type: 'number', minimum: 0, maximum: 1 },
            agentsAnnotating: { type: 'array', items: { type: 'string' } },
            agentsSkipping: { type: 'array', items: { type: 'string' } },
          },
          required: ['lineNumber', 'divergenceScore', 'agentsAnnotating', 'agentsSkipping'],
        },
      },
    },
    required: ['lines'],
};

interface StreamRecord {
  eventName?: string;
  dynamodb?: {
    OldImage?: Record<string, { S?: string }>;
    NewImage?: Record<string, { S?: string }>;
  };
}
interface StreamEvent {
  Records?: StreamRecord[];
}

/** True only for a status transition into UNLOCKED. */
export function isUnlockTransition(r: StreamRecord): boolean {
  return (
    r.dynamodb?.NewImage?.status?.S === 'UNLOCKED' && r.dynamodb?.OldImage?.status?.S !== 'UNLOCKED'
  );
}

function toAnnotations(review: StoredAgentReview): Annotation[] {
  if (review.status !== 'COMPLETE' || !Array.isArray(review.annotations)) return [];
  return review.annotations.filter(
    (a): a is Annotation =>
      !!a &&
      typeof a.lineNumber === 'number' &&
      typeof a.severity === 'string' &&
      typeof a.comment === 'string',
  );
}

/** Validate Bedrock's tool output; returns null when invalid. */
export function validateDisagreementLines(raw: unknown): DisagreementEntry[] | null {
  let value: unknown = raw;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch {
      return null;
    }
  }
  const obj = value as { content?: unknown; lines?: unknown } | null;
  if (!obj || typeof obj !== 'object') return null;
  let input: { lines?: unknown } | undefined = obj;
  if (Array.isArray(obj.content)) {
    const block = obj.content.find((b) => b && b.toolUse);
    input = block?.toolUse?.input;
  }
  if (!input || !Array.isArray(input.lines)) return null;
  const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every((s) => typeof s === 'string');
  for (const l of input.lines) {
    if (
      !l ||
      !Number.isInteger(l.lineNumber) ||
      typeof l.divergenceScore !== 'number' ||
      !(l.divergenceScore >= 0 && l.divergenceScore <= 1) ||
      !strings(l.agentsAnnotating) ||
      !strings(l.agentsSkipping)
    ) {
      return null;
    }
  }
  return input.lines as DisagreementEntry[];
}

function sortLines(lines: DisagreementEntry[]): DisagreementEntry[] {
  return [...lines].sort(
    (a, b) => b.divergenceScore - a.divergenceScore || a.lineNumber - b.lineNumber,
  );
}

async function askBedrock(
  reviews: Array<{ agentRole: string; annotations: Annotation[] }>,
): Promise<DisagreementEntry[] | null> {
  const response = await bedrockClient.send(
    new ConverseCommand({
      modelId: MODEL_ID,
      system: [{ text: SYSTEM_PROMPT }],
      messages: [{ role: 'user', content: [{ text: `Reviews:\n${JSON.stringify(reviews)}` }] }],
      toolConfig: {
        tools: [
          {
            toolSpec: {
              name: DISAGREEMENT_TOOL_NAME,
              description: 'Submit the disagreement map for the reviews',
              inputSchema: { json: DISAGREEMENT_INPUT_SCHEMA as unknown as DocumentType },
            },
          },
        ],
        toolChoice: { tool: { name: DISAGREEMENT_TOOL_NAME } },
      },
      inferenceConfig: { maxTokens: 4096, temperature: 0.2 },
    }),
  );
  const toolUse = response.output?.message?.content?.find((b) => b.toolUse)?.toolUse;
  return validateDisagreementLines(toolUse?.input ?? null);
}

async function buildMap(submissionId: string): Promise<DisagreementEntry[]> {
  const stored = await listAgentReviewsForSubmission(submissionId);
  const reviews = stored.map((r) => ({ agentRole: r.agentRole as string, annotations: toAnnotations(r) }));

  const deterministic = computeDisagreementMap(reviews);
  if (reviews.every((r) => r.annotations.length === 0)) return deterministic;

  try {
    const fromModel = await askBedrock(reviews);
    if (fromModel) return sortLines(fromModel);
    logError({ requestId: submissionId, errorType: 'INVALID_META_RESPONSE', errorMessage: 'Falling back to deterministic map' });
  } catch (err) {
    logError({
      requestId: submissionId,
      errorType: 'BEDROCK_FAILURE',
      errorMessage: err instanceof Error ? err.message : String(err),
    });
  }
  return sortLines(deterministic);
}

async function processSubmission(submissionId: string): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const lines = await Promise.race([
      buildMap(submissionId),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Meta agent exceeded 60s budget')), BUDGET_MS);
      }),
    ]);
    await createDisagreementMap({ submissionId, status: 'COMPLETE', lineAnnotations: lines });
  } catch (err) {
    logError({
      requestId: submissionId,
      errorType: 'META_AGENT_FAILURE',
      errorMessage: err instanceof Error ? err.message : String(err),
    });
    await createDisagreementMap({ submissionId, status: 'FAILED', lineAnnotations: [] });
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** DynamoDB Stream handler: acts only on status -> UNLOCKED transitions. */
export const handler = async (event: StreamEvent): Promise<void> => {
  for (const record of event.Records ?? []) {
    if (!isUnlockTransition(record)) continue;
    const submissionId = record.dynamodb?.NewImage?.id?.S;
    if (!submissionId) continue;
    try {
      await processSubmission(submissionId);
    } catch (err) {
      // Even writing the FAILED record failed; log and continue with other records.
      logError({
        requestId: submissionId,
        errorType: 'DISAGREEMENT_MAP_WRITE_FAILURE',
        errorMessage: err instanceof Error ? err.message : String(err),
      });
    }
  }
};
