import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { getCurrentUser } from 'aws-amplify/auth';
import { client } from '../lib/client';
import SubmissionCard, { type SubmissionCardData } from '../components/SubmissionCard';
import '../components/sessions.css';

type Item = SubmissionCardData & { ownerId: string };

export default function SessionListPage() {
  const [items, setItems] = useState<Item[]>([]);
  const [userId, setUserId] = useState<string | null>(null);
  const [nextToken, setNextToken] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (token?: string | null) => {
    const append = !!token;
    if (append) setLoadingMore(true);
    else setLoading(true);
    setError(null);
    try {
      if (!append) {
        const u = await getCurrentUser();
        setUserId(u.userId);
      }
      const res = await client.models.Submission.list({ nextToken: token ?? null });
      if (res.errors?.length) throw new Error(res.errors.map((e) => e.message).join('; '));
      const page = res.data as unknown as Item[];
      setItems((prev) => {
        const merged = append ? [...prev, ...page] : page;
        const seen = new Set<string>();
        return merged.filter((i) => (seen.has(i.id) ? false : (seen.add(i.id), true)));
      });
      setNextToken(res.nextToken ?? null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load submissions');
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const sorted = [...items].sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? ''));
  const mine = sorted.filter((i) => i.ownerId === userId);
  const shared = sorted.filter((i) => i.ownerId !== userId);

  return (
    <section>
      <div className="sessions-header">
        <h1>Sessions</h1>
        <button type="button" onClick={() => void load()} disabled={loading}>
          Refresh
        </button>
      </div>

      {loading && <p role="status">Loading submissions…</p>}
      {error && (
        <p role="alert">
          Error: {error}{' '}
          <button type="button" onClick={() => void load()}>
            Retry
          </button>
        </p>
      )}

      {!loading && !error && items.length === 0 && (
        <p>
          No submissions yet. <Link to="/submit">Submit code for review</Link>
        </p>
      )}

      {!loading && items.length > 0 && (
        <>
          <h2>My submissions</h2>
          {mine.length === 0 ? (
            <p>You have not submitted anything yet. <Link to="/submit">Submit code</Link></p>
          ) : (
            <div className="sessions-grid">
              {mine.map((s) => (
                <SubmissionCard key={s.id} submission={s} />
              ))}
            </div>
          )}
          <h2>Shared with me</h2>
          {shared.length === 0 ? (
            <p>Nothing has been shared with you.</p>
          ) : (
            <div className="sessions-grid">
              {shared.map((s) => (
                <SubmissionCard key={s.id} submission={s} />
              ))}
            </div>
          )}
        </>
      )}

      {nextToken && !loading && (
        <button type="button" onClick={() => void load(nextToken)} disabled={loadingMore}>
          {loadingMore ? 'Loading…' : 'Load more'}
        </button>
      )}
    </section>
  );
}
