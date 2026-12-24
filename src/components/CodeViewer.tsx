import { useState } from 'react';
import { highlightColor, highlightIntensity } from '../lib/highlight';
import './disagreement.css';

export interface LineInfo {
  lineNumber: number;
  divergenceScore: number;
  agentsAnnotating: string[];
  agentsSkipping: string[];
}

interface Props {
  code: string;
  lines: Map<number, LineInfo>;
  /** Line to mark as selected (e.g. after clicking a top-disagreement entry). */
  activeLine?: number | null;
}

export function lineElementId(n: number): string {
  return `dm-line-${n}`;
}

export function CodeViewer({ code, lines, activeLine }: Props): JSX.Element {
  const [shown, setShown] = useState<number | null>(null);
  const rows = code.split('\n');
  const info = shown != null ? lines.get(shown) : undefined;

  return (
    <div className="dm-code">
      <div className="dm-code-scroll" role="group" aria-label="Code with disagreement highlights">
        {rows.map((text, idx) => {
          const n = idx + 1;
          const li = lines.get(n);
          const flagged = !!li && highlightIntensity(li.divergenceScore) > 0;
          return (
            <div
              key={n}
              id={lineElementId(n)}
              tabIndex={0}
              className={`dm-line${activeLine === n ? ' dm-line-active' : ''}`}
              style={{ background: li ? highlightColor(li.divergenceScore) : undefined }}
              onMouseEnter={() => flagged && setShown(n)}
              onMouseLeave={() => setShown((s) => (s === n ? null : s))}
              onFocus={() => setShown(flagged ? n : null)}
              onBlur={() => setShown((s) => (s === n ? null : s))}
              aria-label={
                flagged
                  ? `Line ${n}, disagreement ${Math.round(li!.divergenceScore * 100)} percent`
                  : undefined
              }
            >
              <span className="dm-gutter">{n}</span>
              <span className="dm-text">{text || ' '}</span>
            </div>
          );
        })}
      </div>
      {info && (
        <div className="dm-detail" role="status">
          <strong>Line {info.lineNumber}</strong> · disagreement{' '}
          {Math.round(info.divergenceScore * 100)}%
          <div>Flagged by: {info.agentsAnnotating.length ? info.agentsAnnotating.join(', ') : 'none'}</div>
          <div>Skipped by: {info.agentsSkipping.length ? info.agentsSkipping.join(', ') : 'none'}</div>
        </div>
      )}
    </div>
  );
}
