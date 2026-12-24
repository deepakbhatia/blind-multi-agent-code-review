import { useState } from 'react';
import type { FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { fetchAuthSession, getCurrentUser } from 'aws-amplify/auth';
import { uploadData } from 'aws-amplify/storage';
import { client } from '../lib/client';
import CodeInputPanel from '../components/CodeInputPanel';
import type { CodeInputValue } from '../components/CodeInputPanel';
import { detectLanguage } from '../lib/validation';

const parseIds = (s: string): string[] =>
  s.split(',').map((x) => x.trim()).filter((x) => x.length > 0);

export default function SubmissionPage() {
  const navigate = useNavigate();
  const [input, setInput] = useState<CodeInputValue>({ mode: 'paste', text: '', valid: false });
  const [teamIds, setTeamIds] = useState('');
  const [observerIds, setObserverIds] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const canSubmit = input.valid && !submitting;

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    setSubmitting(true);
    setError(null);
    try {
      // ownerId must be the Cognito sub: the unlock/reveal resolvers compare it to identity.sub.
      await fetchAuthSession();
      const { userId } = await getCurrentUser();

      let codeText: string | null = null;
      let s3Key: string | null = null;
      let language = 'unknown';

      if (input.mode === 'file' && input.file) {
        const file = input.file;
        language = detectLanguage(file.name);
        try {
          const result = await uploadData({
            path: ({ identityId }) => `code-uploads/${identityId}/${Date.now()}-${file.name}`,
            data: file,
          }).result;
          s3Key = result.path; // full object key
        } catch (err) {
          throw new Error(`File upload failed: ${err instanceof Error ? err.message : String(err)}`);
        }
      } else if (input.mode === 'paste') {
        codeText = input.text;
      }

      const { data, errors } = await client.models.Submission.create({
        ownerId: userId,
        codeText,
        s3Key,
        language,
        status: 'PENDING',
        unlocked: false,
        agentCount: 3,
        completedAgentCount: 0,
        teamMemberIds: parseIds(teamIds),
        observerIds: parseIds(observerIds),
      });
      if (errors?.length || !data) {
        throw new Error(errors?.map((x) => x.message).join('; ') || 'Failed to create submission.');
      }
      navigate(`/review/${(data as unknown as { id: string }).id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setSubmitting(false);
    }
  };

  const fieldStyle = { width: '100%', boxSizing: 'border-box' as const, padding: '0.4rem' };

  return (
    <form onSubmit={onSubmit} style={{ maxWidth: 800, margin: '0 auto', display: 'grid', gap: '1rem' }}>
      <h1 style={{ margin: 0 }}>Submit code for review</h1>
      <CodeInputPanel disabled={submitting} onChange={setInput} />
      <label>
        Team member IDs (optional, comma-separated Cognito subs)
        <input style={fieldStyle} value={teamIds} disabled={submitting} onChange={(e) => setTeamIds(e.target.value)} />
      </label>
      <label>
        Observer IDs (optional, comma-separated Cognito subs)
        <input
          style={fieldStyle}
          value={observerIds}
          disabled={submitting}
          onChange={(e) => setObserverIds(e.target.value)}
        />
      </label>
      {error && (
        <div role="alert" style={{ color: '#c00' }}>
          {error}
        </div>
      )}
      <button type="submit" disabled={!canSubmit} style={{ padding: '0.6rem 1rem' }}>
        {submitting ? 'Submitting…' : error && input.mode === 'file' ? 'Retry submit' : 'Submit for review'}
      </button>
    </form>
  );
}
