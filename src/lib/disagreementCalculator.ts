import type { AgentOutput } from '../../amplify/functions/shared/agentReviewParser';

/** One review fed into the calculator. `agentRole` is optional for plain AgentOutput values. */
export type DisagreementReviewInput = Pick<AgentOutput, 'annotations'> &
  Partial<Omit<AgentOutput, 'annotations'>> & { agentRole?: string };

export interface DisagreementEntry {
  lineNumber: number;
  /** 0.0 (full agreement) to 1.0 (maximum divergence). */
  divergenceScore: number;
  agentsAnnotating: string[];
  agentsSkipping: string[];
}

/**
 * Deterministic, pure disagreement computation (no AWS imports).
 *
 * Per line, with n agents, s of them skipping and d distinct annotation
 * contents (severity + comment) among the annotators:
 *   score = 0.5 * (s / n) + 0.5 * ((d - 1) / (n - 1))   (second term 0 when d <= 1)
 * Score is 0 only when every agent annotated identically; any skip or content
 * difference makes it > 0. Max is below or equal to 1.0.
 *
 * Output choice: lines with score 0.0 are OMITTED, so the result lists exactly
 * the lines where agents diverge. Sorted by score DESC, then lineNumber ASC.
 */
export function computeDisagreementMap(reviews: DisagreementReviewInput[]): DisagreementEntry[] {
  const n = reviews.length;
  if (n === 0) return [];

  const names = reviews.map((r, i) => r.agentRole ?? `agent-${i}`);
  // per agent: lineNumber -> canonical content key
  const perAgent = reviews.map((r) => {
    const byLine = new Map<number, string[]>();
    for (const a of r.annotations ?? []) {
      const list = byLine.get(a.lineNumber) ?? [];
      list.push(JSON.stringify([a.severity, a.comment]));
      byLine.set(a.lineNumber, list);
    }
    const keys = new Map<number, string>();
    for (const [line, list] of byLine) keys.set(line, list.sort().join('|'));
    return keys;
  });

  const lines = new Set<number>();
  for (const m of perAgent) for (const line of m.keys()) lines.add(line);

  const result: DisagreementEntry[] = [];
  for (const lineNumber of lines) {
    const annotating: string[] = [];
    const skipping: string[] = [];
    const contents = new Set<string>();
    perAgent.forEach((m, i) => {
      const key = m.get(lineNumber);
      if (key === undefined) {
        skipping.push(names[i]!);
      } else {
        annotating.push(names[i]!);
        contents.add(key);
      }
    });

    const skipTerm = 0.5 * (skipping.length / n);
    const contentTerm = contents.size > 1 && n > 1 ? 0.5 * ((contents.size - 1) / (n - 1)) : 0;
    const divergenceScore = Math.min(1, skipTerm + contentTerm);
    if (divergenceScore <= 0) continue;

    result.push({ lineNumber, divergenceScore, agentsAnnotating: annotating, agentsSkipping: skipping });
  }

  return result.sort((a, b) => b.divergenceScore - a.divergenceScore || a.lineNumber - b.lineNumber);
}
