/** Pure submission input validation. No AWS or React imports. */

export const MAX_TEXT_CHARS = 50_000;
export const MAX_FILE_BYTES = 1_048_576;
export const ALLOWED_EXTENSIONS = [
  '.js', '.ts', '.py', '.go', '.java', '.rb', '.rs', '.cpp', '.c', '.cs', '.php', '.swift',
] as const;

export type SubmissionInput =
  | { kind: 'text'; text: string }
  | { kind: 'file'; name: string; size: number };

export type ValidationResult = { ok: true } | { ok: false; error: string };

function extensionOf(name: string): string {
  const i = name.lastIndexOf('.');
  return i < 0 ? '' : name.slice(i).toLowerCase();
}

export function validateSubmissionInput(input: SubmissionInput): ValidationResult {
  if (input.kind === 'text') {
    const len = input.text.length;
    if (len < 1) return { ok: false, error: 'Code must not be empty.' };
    if (len > MAX_TEXT_CHARS) {
      return {
        ok: false,
        error: `Code exceeds the ${MAX_TEXT_CHARS.toLocaleString('en-US')} character limit (${len.toLocaleString('en-US')}).`,
      };
    }
    return { ok: true };
  }
  const ext = extensionOf(input.name);
  if (!(ALLOWED_EXTENSIONS as readonly string[]).includes(ext)) {
    return {
      ok: false,
      error: `Unsupported file type "${ext || input.name}". Allowed types: ${ALLOWED_EXTENSIONS.join(', ')}.`,
    };
  }
  if (input.size > MAX_FILE_BYTES) {
    return { ok: false, error: 'File exceeds the 1 MB size limit.' };
  }
  return { ok: true };
}

const LANGUAGE_BY_EXT: Record<string, string> = {
  '.js': 'javascript', '.ts': 'typescript', '.py': 'python', '.go': 'go', '.java': 'java',
  '.rb': 'ruby', '.rs': 'rust', '.cpp': 'cpp', '.c': 'c', '.cs': 'csharp', '.php': 'php',
  '.swift': 'swift',
};

/** Language from a filename extension; 'unknown' for pasted text or unrecognized files. */
export function detectLanguage(filenameOrNull: string | null | undefined): string {
  if (!filenameOrNull) return 'unknown';
  return LANGUAGE_BY_EXT[extensionOf(filenameOrNull)] ?? 'unknown';
}
