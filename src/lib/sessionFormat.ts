export type SubmissionStatus = 'PENDING' | 'IN_REVIEW' | 'READY_TO_UNLOCK' | 'UNLOCKED';

export const STATUS_LABELS: Record<SubmissionStatus, string> = {
  PENDING: 'Pending',
  IN_REVIEW: 'In review',
  READY_TO_UNLOCK: 'Ready to unlock',
  UNLOCKED: 'Unlocked',
};

export function statusLabel(status: string | null | undefined): string {
  return (status && STATUS_LABELS[status as SubmissionStatus]) || 'Unknown';
}

/** Relative time such as "5 minutes ago". */
export function relativeTime(iso: string | null | undefined, now: number = Date.now()): string {
  if (!iso) return '';
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return '';
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 60) return 'just now';
  const units: Array<[number, string]> = [
    [86400 * 365, 'year'],
    [86400 * 30, 'month'],
    [86400, 'day'],
    [3600, 'hour'],
    [60, 'minute'],
  ];
  for (const [size, name] of units) {
    if (s >= size) {
      const n = Math.floor(s / size);
      return `${n} ${name}${n === 1 ? '' : 's'} ago`;
    }
  }
  return 'just now';
}

/** First `maxLines` lines of code, or null when there is no text. */
export function codePreview(codeText: string | null | undefined, maxLines = 3): string | null {
  if (!codeText) return null;
  return codeText.split('\n').slice(0, maxLines).map((l) => l.slice(0, 120)).join('\n');
}
