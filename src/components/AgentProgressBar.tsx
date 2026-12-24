import type { ReviewView } from '../lib/reviewState';
import './review.css';

interface Props {
  progress: { completed: number; total: number };
  unlocked: boolean;
  reviews?: ReviewView[];
}

const BAD = new Set(['TIMED_OUT', 'FAILED', 'PARSE_ERROR']);

/** Shows only counts. Never verdicts or scores. */
export function AgentProgressBar({ progress, unlocked, reviews = [] }: Props): JSX.Element {
  const { completed, total } = progress;
  const pct = total > 0 ? Math.round((completed / total) * 100) : 0;
  // Review statuses are unreadable before unlock, so the warning is only possible after.
  const failed = unlocked ? reviews.filter((r) => r.status && BAD.has(r.status)) : [];

  return (
    <section className="review-progress" aria-label="Agent progress">
      <p>
        <strong>
          {completed} of {total} agents finished
        </strong>
      </p>
      <div
        className="review-progress__track"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={completed}
      >
        <div className="review-progress__fill" style={{ width: `${pct}%` }} />
      </div>
      {!unlocked && (
        <p className="review-note">Agents that time out or fail still count toward the total.</p>
      )}
      {failed.length > 0 && (
        <div className="review-banner review-banner--warn" role="alert">
          {failed.length} agent review{failed.length > 1 ? 's' : ''} did not complete normally (
          {failed.map((r) => `${r.agentRole ?? 'agent'}: ${r.status}`).join(', ')}).
        </div>
      )}
    </section>
  );
}
