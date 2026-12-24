import { highlightColor } from '../lib/highlight';
import './disagreement.css';

export function DisagreementLegend(): JSX.Element {
  const gradient = `linear-gradient(to right, rgba(255, 99, 32, 0), ${highlightColor(1)})`;
  return (
    <div className="dm-legend">
      <div className="dm-legend-bar" style={{ background: gradient }} aria-hidden="true" />
      <div className="dm-legend-labels">
        <span>Agents agree</span>
        <span>Agents disagree</span>
      </div>
      <p className="dm-legend-note">
        Disagreement marks where human review is most needed.
      </p>
    </div>
  );
}
