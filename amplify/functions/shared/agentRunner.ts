import { ConverseCommand } from '@aws-sdk/client-bedrock-runtime';
import type { DocumentType } from '@smithy/types';
import { incrementCompletedCount, writeAgentReview } from './appSyncClient';
import { exponentialBackoffMs } from './backoff';
import { bedrockClient } from './bedrockClient';
import { logError } from './logger';
import { parseBedrockResponse, ReviewParseError } from './agentReviewParser';

export type AgentRole = 'SECURITY' | 'PERFORMANCE' | 'READABILITY';

export interface AgentInput {
  submissionId: string;
  codeContent: string;
  agentRole: AgentRole;
}

const MODEL_ID = process.env.AGENT_MODEL_ID ?? 'us.amazon.nova-pro-v1:0';
const MAX_ATTEMPTS = 3; // 1 initial + 2 retries
const TOTAL_AGENTS = 3;

export const REVIEW_TOOL_NAME = 'submit_code_review';

export const REVIEW_INPUT_SCHEMA = {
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
};

/** Prefix each line with its 1-based line number so model lineNumbers are accurate. */
export function numberLines(code: string): string {
  return code
    .split('\n')
    .map((l, i) => `${i + 1}: ${l}`)
    .join('\n');
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Run one blind review: only this agent's role prompt and the code are used. */
export async function runAgent(
  event: AgentInput,
  agentRole: AgentRole,
  systemPrompt: string,
): Promise<void> {
  const { submissionId, codeContent } = event;
  let lastError: unknown;
  let lastRaw: string | undefined;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      const response = await bedrockClient.send(
        new ConverseCommand({
          modelId: MODEL_ID,
          system: [{ text: systemPrompt }],
          messages: [
            {
              role: 'user',
              content: [
                { text: `Review the following code (each line is prefixed with its line number):\n\n${numberLines(codeContent)}` },
              ],
            },
          ],
          toolConfig: {
            tools: [
              {
                toolSpec: {
                  name: REVIEW_TOOL_NAME,
                  description: 'Submit the structured code review result',
                  inputSchema: { json: REVIEW_INPUT_SCHEMA as unknown as DocumentType },
                },
              },
            ],
            toolChoice: { tool: { name: REVIEW_TOOL_NAME } },
          },
          inferenceConfig: { maxTokens: 4096, temperature: 0.2 },
        }),
      );
      const toolUse = response.output?.message?.content?.find((b) => b.toolUse)?.toolUse;
      lastRaw = JSON.stringify(toolUse?.input ?? response.output ?? null);
      const review = parseBedrockResponse(lastRaw);
      await writeAgentReview({ submissionId, agentRole, status: 'COMPLETE', ...review });
      await incrementCompletedCount(submissionId, TOTAL_AGENTS);
      return;
    } catch (err) {
      lastError = err;
      if (!(err instanceof ReviewParseError)) lastRaw = undefined;
      if (attempt < MAX_ATTEMPTS) await sleep(exponentialBackoffMs(attempt));
    }
  }

  const isParse = lastError instanceof ReviewParseError;
  logError({
    requestId: submissionId,
    agentRole,
    errorType: isParse ? 'PARSE_ERROR' : 'BEDROCK_FAILURE',
    errorMessage: lastError instanceof Error ? lastError.message : String(lastError),
    ...(isParse ? { rawResponse: lastRaw } : {}),
  });
  await writeAgentReview({
    submissionId,
    agentRole,
    status: isParse ? 'PARSE_ERROR' : 'TIMED_OUT',
  });
  await incrementCompletedCount(submissionId, TOTAL_AGENTS);
}
