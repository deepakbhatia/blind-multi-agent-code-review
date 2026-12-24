export interface Progress {
  completedAgentCount: number;
  status: 'IN_REVIEW' | 'READY_TO_UNLOCK';
}

/**
 * Pure transition: given the current finished-agent count, return the count
 * after one more agent finishes (in any outcome) and the resulting status.
 */
export function nextProgress(current: number, total: number): Progress {
  const completedAgentCount = current + 1;
  return {
    completedAgentCount,
    status: completedAgentCount >= total ? 'READY_TO_UNLOCK' : 'IN_REVIEW',
  };
}
