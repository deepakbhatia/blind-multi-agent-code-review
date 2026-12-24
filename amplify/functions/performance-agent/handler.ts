import { runAgent, type AgentInput } from '../shared/agentRunner';

const AGENT_ROLE = 'PERFORMANCE' as const;

const SYSTEM_PROMPT = `You are a senior performance engineer performing a blind code review.
Identify algorithmic complexity issues (Big-O), memory leaks, unnecessary allocations,
blocking I/O, N+1 query patterns, and runtime bottlenecks. Return structured JSON only.`;

export const handler = async (event: AgentInput): Promise<void> => {
  await runAgent(event, AGENT_ROLE, SYSTEM_PROMPT);
};
