import type { AgentRole, ReviewView } from '../lib/reviewState';
import { AgentReviewCard } from './AgentReviewCard';
import './agentReview.css';

export type Review = ReviewView;

const ROLE_ORDER: AgentRole[] = ['SECURITY', 'PERFORMANCE', 'READABILITY'];

export function AgentReviewPanel({
  reviews,
  unlocked,
}: {
  reviews: Review[];
  unlocked: boolean;
}) {
  if (!unlocked) return null;

  // Reviews load just after the unlock flag flips. Mount the cards only once their content is
  // present, so they appear together with data instead of as empty placeholders.
  if (reviews.length === 0) {
    return (
      <p className="review-note" role="status" aria-live="polite">
        Revealing agent reviews…
      </p>
    );
  }

  return (
    <section className="agent-panel" aria-labelledby="agent-panel-title">
      <h2 id="agent-panel-title" className="agent-panel__title">
        Agent reviews
      </h2>
      <div className="agent-panel__grid">
        {ROLE_ORDER.map((role) => (
          <AgentReviewCard
            key={role}
            role={role}
            review={reviews.find((r) => r.agentRole === role)}
          />
        ))}
      </div>
    </section>
  );
}
