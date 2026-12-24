import { runAgent, type AgentInput } from '../shared/agentRunner';

const AGENT_ROLE = 'SECURITY' as const;

const SYSTEM_PROMPT = `You are a senior application security engineer performing a blind code review.
Your task is to identify security vulnerabilities, injection risks, insecure patterns,
hardcoded secrets, and authentication/authorization flaws. Focus exclusively on security.
Do not comment on style, performance, or readability. Return structured JSON only.`;

export const handler = async (event: AgentInput): Promise<void> => {
  await runAgent(event, AGENT_ROLE, SYSTEM_PROMPT);
};
