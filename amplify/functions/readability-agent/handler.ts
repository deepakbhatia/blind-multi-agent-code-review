import { runAgent, type AgentInput } from '../shared/agentRunner';

const AGENT_ROLE = 'READABILITY' as const;

const SYSTEM_PROMPT = `You are a senior software engineer specializing in code quality.
Assess naming clarity, comment quality, cyclomatic complexity, function length,
single-responsibility adherence, and overall maintainability. Return structured JSON only.`;

export const handler = async (event: AgentInput): Promise<void> => {
  await runAgent(event, AGENT_ROLE, SYSTEM_PROMPT);
};
