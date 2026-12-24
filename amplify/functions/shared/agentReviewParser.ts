export type Verdict = 'APPROVE' | 'REQUEST_CHANGES' | 'NEEDS_DISCUSSION';
export type Severity = 'INFO' | 'WARNING' | 'ERROR';

export interface Annotation {
  lineNumber: number;
  severity: Severity;
  comment: string;
}

export interface AgentOutput {
  verdict: Verdict;
  score: number;
  annotations: Annotation[];
}

/** Thrown when a Bedrock response does not match the review schema. */
export class ReviewParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ReviewParseError';
  }
}

const VERDICTS: readonly string[] = ['APPROVE', 'REQUEST_CHANGES', 'NEEDS_DISCUSSION'];
const SEVERITIES: readonly string[] = ['INFO', 'WARNING', 'ERROR'];

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/**
 * Validate a Bedrock response (or a bare tool input) against the
 * `submit_code_review` schema. Accepts a Bedrock Converse response
 * (`{ output: { message: { content: [{ toolUse: { input } }] } } }`), a JSON string of either,
 * or the tool input object itself. Throws ReviewParseError when invalid.
 */
export function parseBedrockResponse(raw: unknown): AgentOutput {
  let value: unknown = raw;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch {
      throw new ReviewParseError('Response is not valid JSON (parse failure)');
    }
  }
  if (!isObject(value)) throw new ReviewParseError('Response schema invalid: not an object');

  // Converse response: { output: { message: { content: [{ toolUse: { input } }] } } }
  const output = value.output;
  const content = isObject(output) && isObject(output.message) ? output.message.content : value.content;
  if (Array.isArray(content)) {
    const block = content.find((b: unknown) => isObject(b) && isObject(b.toolUse)) as
      | { toolUse: Record<string, unknown> }
      | undefined;
    if (!block) throw new ReviewParseError('Response schema invalid: no toolUse block');
    value = block.toolUse.input;
    if (!isObject(value)) throw new ReviewParseError('Response schema invalid: tool input not an object');
  }

  const { verdict, score, annotations } = value as Record<string, unknown>;
  if (typeof verdict !== 'string' || !VERDICTS.includes(verdict)) {
    throw new ReviewParseError('Response schema invalid: bad verdict');
  }
  if (typeof score !== 'number' || !Number.isInteger(score) || score < 0 || score > 100) {
    throw new ReviewParseError('Response schema invalid: score must be integer 0-100');
  }
  if (!Array.isArray(annotations)) {
    throw new ReviewParseError('Response schema invalid: annotations must be an array');
  }
  const parsed: Annotation[] = annotations.map((a, i) => {
    if (
      !isObject(a) ||
      typeof a.lineNumber !== 'number' ||
      !Number.isInteger(a.lineNumber) ||
      typeof a.severity !== 'string' ||
      !SEVERITIES.includes(a.severity) ||
      typeof a.comment !== 'string'
    ) {
      throw new ReviewParseError(`Response schema invalid: annotation ${i}`);
    }
    return { lineNumber: a.lineNumber, severity: a.severity as Severity, comment: a.comment };
  });

  return { verdict: verdict as Verdict, score, annotations: parsed };
}
