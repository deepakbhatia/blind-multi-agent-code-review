/** Pure helpers for disagreement heat-map colouring. */

export const MAX_ALPHA = 0.55;

/** Maps a divergence score to [0, 1] linearly; non-finite input yields 0. */
export function highlightIntensity(score: number): number {
  if (typeof score !== 'number' || !Number.isFinite(score)) return 0;
  return Math.min(1, Math.max(0, score));
}

/** CSS colour for a divergence score. Score 0 is transparent. */
export function highlightColor(score: number): string {
  const i = highlightIntensity(score);
  if (i === 0) return 'transparent';
  const alpha = Math.round(i * MAX_ALPHA * 1000) / 1000;
  return `rgba(255, 99, 32, ${alpha})`;
}
