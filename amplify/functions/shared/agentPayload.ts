/**
 * Pure builder for the payload the dispatcher sends to each agent Lambda.
 * Returns exactly { submissionId, codeContent, agentRole }: no owner, team,
 * observer, or other agents' data (Requirement 2.2, Property 4).
 */
export type AgentRole = 'SECURITY' | 'PERFORMANCE' | 'READABILITY';

export interface AgentPayload {
  submissionId: string;
  codeContent: string;
  agentRole: AgentRole;
}

export function buildAgentPayload(
  submission: { id: string },
  codeContent: string,
  agentRole: AgentRole,
): AgentPayload {
  return { submissionId: submission.id, codeContent, agentRole };
}
