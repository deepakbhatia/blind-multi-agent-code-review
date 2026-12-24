import { useMemo, useState } from 'react';
import { parseJsonArray } from '../lib/reviewState';
import { CodeViewer, lineElementId, type LineInfo } from './CodeViewer';
import { DisagreementLegend } from './DisagreementLegend';
import './disagreement.css';

export type DisagreementMapRecord = {
  lineAnnotations?: unknown;
  [key: string]: any;
};

interface Props {
  code: string | null;
  disagreementMap: DisagreementMapRecord | null;
  mapStatus: 'idle' | 'pending' | 'complete' | 'failed' | 'timeout';
  onRetry: () => void;
}

function toStrings(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
}

function parseLines(raw: unknown): LineInfo[] {
  const out: LineInfo[] = [];
  for (const a of parseJsonArray(raw)) {
    const e = a as any;
    const lineNumber = Number(e?.lineNumber);
    const score = Number(e?.divergenceScore);
    if (!Number.isInteger(lineNumber) || lineNumber < 1 || !Number.isFinite(score)) continue;
    out.push({
      lineNumber,
      divergenceScore: Math.min(1, Math.max(0, score)),
      agentsAnnotating: toStrings(e.agentsAnnotating),
      agentsSkipping: toStrings(e.agentsSkipping),
    });
  }
  return out;
}

export function DisagreementMapPanel({ code, disagreementMap, mapStatus, onRetry }: Props): JSX.Element {
  const [active, setActive] = useState<number | null>(null);

  const lines = useMemo(() => parseLines(disagreementMap?.lineAnnotations), [disagreementMap]);
  const byLine = useMemo(() => new Map(lines.map((l) => [l.lineNumber, l])), [lines]);
  const top = useMemo(
    () =>
      [...lines]
        .filter((l) => l.divergenceScore > 0)
        .sort((a, b) => b.divergenceScore - a.divergenceScore || a.lineNumber - b.lineNumber)
        .slice(0, 5),
    [lines],
  );

  if (mapStatus === 'idle' || mapStatus === 'pending') {
    return (
      <section className="dm-panel" aria-live="polite">
        <div className="dm-status">
          <span className="dm-spinner" aria-hidden="true" />
          <span>Meta-agent is comparing reviews…</span>
        </div>
      </section>
    );
  }

  if (mapStatus === 'failed' || mapStatus === 'timeout') {
    return (
      <section className="dm-panel">
        <div className="dm-error" role="alert">
          <p>
            {mapStatus === 'timeout'
              ? 'The disagreement map is taking longer than expected.'
              : 'The disagreement map could not be generated.'}{' '}
            The agent reviews are still shown above.
          </p>
          <button type="button" onClick={onRetry}>
            Retry
          </button>
        </div>
      </section>
    );
  }

  if (top.length === 0) {
    return (
      <section className="dm-panel">
        <p>The agents agreed on every line.</p>
      </section>
    );
  }

  const goTo = (n: number) => {
    setActive(n);
    const el = document.getElementById(lineElementId(n));
    if (el) {
      el.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
      el.focus({ preventScroll: true });
    }
  };

  return (
    <section className="dm-panel">
      <h3>Top disagreements</h3>
      <ol className="dm-top">
        {top.map((l) => (
          <li key={l.lineNumber}>
            {code != null ? (
              <button type="button" onClick={() => goTo(l.lineNumber)}>
                Line {l.lineNumber} · {Math.round(l.divergenceScore * 100)}%
              </button>
            ) : (
              <span>
                Line {l.lineNumber} · {Math.round(l.divergenceScore * 100)}%
              </span>
            )}
            <span className="dm-top-agents">
              {' '}
              flagged by {l.agentsAnnotating.join(', ') || 'none'}; skipped by{' '}
              {l.agentsSkipping.join(', ') || 'none'}
            </span>
          </li>
        ))}
      </ol>
      <DisagreementLegend />
      {code != null ? (
        <CodeViewer code={code} lines={byLine} activeLine={active} />
      ) : (
        <p className="dm-note">The inline preview is available only for pasted code.</p>
      )}
    </section>
  );
}
