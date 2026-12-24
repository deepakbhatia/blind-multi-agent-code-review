import { useParams } from 'react-router-dom';
import { useReview } from '../hooks/useReview';
import { AgentProgressBar } from '../components/AgentProgressBar';
import { UnlockButton } from '../components/UnlockButton';
import { AgentReviewPanel } from '../components/AgentReviewPanel';
import { DisagreementMapPanel } from '../components/DisagreementMapPanel';
import '../components/review.css';

export default function ReviewPage() {
  const { id } = useParams<{ id: string }>();
  const {
    submission,
    reviews,
    disagreementMap,
    mapStatus,
    isOwner,
    progress,
    unlock,
    unlocking,
    unlockError,
    loading,
    error,
    refetch,
  } = useReview(id);

  if (loading && !submission) return <p>Loading review…</p>;

  if (error || !submission) {
    return (
      <div className="review-banner review-banner--error" role="alert">
        <p>
          {error
            ? `Could not load this submission: ${error.message}`
            : 'Submission not found, or you do not have access to it.'}
        </p>
        <button type="button" onClick={() => void refetch()}>
          Retry
        </button>
      </div>
    );
  }

  const unlocked = !!submission.unlocked;
  const codeText = submission.codeText ?? null;

  return (
    <div>
      <div className="review-header">
        <h1>Review</h1>
        <span className="review-badge">{submission.status ?? 'PENDING'}</span>
        {submission.language && <span className="review-badge">{submission.language}</span>}
      </div>

      <div className="review-banner review-banner--blind">
        <strong>Blind review:</strong> reviews are sealed server-side until the owner unlocks. No agent
        verdicts or scores are visible, to anyone, before then.
      </div>

      <AgentProgressBar progress={progress} unlocked={unlocked} reviews={reviews} />
      <UnlockButton
        submission={submission}
        isOwner={isOwner}
        unlock={unlock}
        unlocking={unlocking}
        unlockError={unlockError}
        refetch={refetch}
      />

      {unlocked && (
        <>
          <AgentReviewPanel reviews={reviews} unlocked={unlocked} />
          <DisagreementMapPanel
            code={codeText}
            disagreementMap={disagreementMap}
            mapStatus={mapStatus}
            onRetry={refetch}
          />
        </>
      )}
    </div>
  );
}
