import { Link } from 'react-router-dom';
import { codePreview, relativeTime, statusLabel } from '../lib/sessionFormat';
import './sessions.css';

export interface SubmissionCardData {
  id: string;
  status?: string | null;
  unlocked?: boolean | null;
  codeText?: string | null;
  s3Key?: string | null;
  language?: string | null;
  agentCount?: number | null;
  completedAgentCount?: number | null;
  createdAt?: string | null;
}

export default function SubmissionCard({ submission: s }: { submission: SubmissionCardData }) {
  const revealed = s.unlocked === true || s.status === 'UNLOCKED';
  const preview = s.s3Key ? 'Uploaded file' : codePreview(s.codeText);
  return (
    <Link to={`/review/${s.id}`} className="submission-card" aria-label={`Open review ${s.id}`}>
      <div className="submission-card__row">
        <span className={`status-badge status-badge--${s.status ?? 'PENDING'}`}>{statusLabel(s.status)}</span>
        <span>{revealed ? '🔓 Revealed' : '🔒 Sealed'}</span>
      </div>
      <div className="submission-card__row">
        <span>{s.language || 'unknown language'}</span>
        <span>{relativeTime(s.createdAt)}</span>
      </div>
      <pre className="submission-card__preview">{preview ?? ''}</pre>
      <div className="submission-card__row">
        <span>
          Agents: {s.completedAgentCount ?? 0} / {s.agentCount ?? 3}
        </span>
      </div>
    </Link>
  );
}
