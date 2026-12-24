import { parseAnnotations, type AgentRole, type ReviewView } from '../lib/reviewState';
import './agentReview.css';

export const ROLE_META: Record<AgentRole, { label: string; icon: string }> = {
  SECURITY: { label: 'Security', icon: '🛡️' },
  PERFORMANCE: { label: 'Performance', icon: '⚡' },
  READABILITY: { label: 'Readability', icon: '📖' },
};

const VERDICT_LABEL: Record<string, string> = {
  APPROVE: 'Approve',
  REQUEST_CHANGES: 'Request changes',
  NEEDS_DISCUSSION: 'Needs discussion',
};
const VERDICT_ICON: Record<string, string> = {
  APPROVE: '✓',
  REQUEST_CHANGES: '✕',
  NEEDS_DISCUSSION: '?',
};
const SEVERITY_ICON: Record<string, string> = { INFO: 'ℹ', WARNING: '⚠', ERROR: '⛔' };
const FAILURE_LABEL: Record<string, string> = {
  FAILED: 'This agent failed',
  TIMED_OUT: 'This agent timed out',
  PARSE_ERROR: 'This agent returned an unreadable response',
};

interface Props {
  role: AgentRole;
  review?: ReviewView | undefined;
}

export function AgentReviewCard({ role, review }: Props) {
  const meta = ROLE_META[role];
  const headingId = `agent-review-${role.toLowerCase()}`;
  const status = review?.status ?? undefined;
  const failed = !!status && FAILURE_LABEL[status] !== undefined;
  const waiting = !review;

  const annotations = review
    ? parseAnnotations(review.annotations)
        .map((a) => ({
          line: Number(a.lineNumber ?? a.line),
          severity: String(a.severity ?? 'INFO').toUpperCase(),
          comment: String(a.comment ?? a.message ?? ''),
        }))
        .sort((a, b) => (a.line || 0) - (b.line || 0))
    : [];

  const score =
    typeof review?.score === 'number' ? Math.max(0, Math.min(100, Math.round(review.score))) : null;
  const verdict = review?.verdict ?? null;

  return (
    <section
      className={`agent-card agent-card--${role.toLowerCase()}${failed || waiting ? ' agent-card--muted' : ''}`}
      aria-labelledby={headingId}
    >
      <header className="agent-card__header">
        <span className="agent-card__icon" aria-hidden="true">
          {meta.icon}
        </span>
        <h3 id={headingId} className="agent-card__title">
          {meta.label} agent
        </h3>
      </header>

      {waiting ? (
        <p className="agent-card__notice">No review received from this agent yet.</p>
      ) : failed ? (
        <div className="agent-card__error" role="alert">
          <strong>{FAILURE_LABEL[status!]} ({status}).</strong>
          <p>This agent did not produce a review. The other agents' reviews are unaffected.</p>
        </div>
      ) : (
        <>
          <div className="agent-card__summary">
            {verdict && (
              <span className={`verdict-chip verdict-chip--${verdict.toLowerCase()}`}>
                <span aria-hidden="true">{VERDICT_ICON[verdict] ?? ''} </span>
                {VERDICT_LABEL[verdict] ?? verdict}
              </span>
            )}
            {score !== null && (
              <div className="agent-card__score">
                <span className="agent-card__score-num">
                  {score}
                  <span className="agent-card__score-max">/100</span>
                </span>
                <div
                  className="score-bar"
                  role="meter"
                  aria-label={`${meta.label} score`}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={score}
                >
                  <div className="score-bar__fill" style={{ width: `${score}%` }} />
                </div>
              </div>
            )}
          </div>

          <h4 className="agent-card__subtitle">Annotations ({annotations.length})</h4>
          {annotations.length === 0 ? (
            <p className="agent-card__notice">No line annotations.</p>
          ) : (
            <ul className="annotation-list">
              {annotations.map((a, i) => (
                <li key={i} className="annotation">
                  <span className="annotation__line">
                    {Number.isFinite(a.line) ? `Line ${a.line}` : 'Line ?'}
                  </span>
                  <span className={`severity-badge severity-badge--${a.severity.toLowerCase()}`}>
                    <span aria-hidden="true">{SEVERITY_ICON[a.severity] ?? ''} </span>
                    {a.severity}
                  </span>
                  <span className="annotation__comment">{a.comment}</span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
