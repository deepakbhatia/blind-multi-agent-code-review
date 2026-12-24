import type { SubmissionView } from '../lib/reviewState';
import { UNLOCK_CONFLICT_MESSAGE } from '../lib/reviewState';
import './review.css';

interface Props {
  submission: SubmissionView;
  isOwner: boolean;
  unlock: () => Promise<void>;
  unlocking: boolean;
  unlockError: string | null;
  refetch: () => Promise<void>;
}

export function UnlockButton({ submission, isOwner, unlock, unlocking, unlockError, refetch }: Props): JSX.Element | null {
  if (submission.unlocked) return null;

  if (!isOwner) {
    return <p className="review-note">Waiting for the owner to unlock</p>;
  }

  const ready = submission.status === 'READY_TO_UNLOCK';
  const conflict = unlockError === UNLOCK_CONFLICT_MESSAGE;

  return (
    <div className="review-unlock">
      <button type="button" onClick={() => void unlock()} disabled={!ready || unlocking}>
        {unlocking ? 'Unlocking…' : 'Unlock reviews'}
      </button>
      {!ready && <p className="review-note">Available once all agents have finished.</p>}
      {unlockError && (
        <div className="review-banner review-banner--error" role="alert">
          <p>{unlockError}</p>
          {conflict && (
            <button type="button" onClick={() => void refetch()}>
              Refresh
            </button>
          )}
        </div>
      )}
    </div>
  );
}
