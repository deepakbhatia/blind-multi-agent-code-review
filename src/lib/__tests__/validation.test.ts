import { describe, it, expect } from 'vitest';
import {
  validateSubmissionInput,
  detectLanguage,
  MAX_TEXT_CHARS,
  MAX_FILE_BYTES,
  ALLOWED_EXTENSIONS,
} from '../validation';

const file = (name: string, size = 10) => validateSubmissionInput({ kind: 'file', name, size });
const text = (t: string) => validateSubmissionInput({ kind: 'text', text: t });

describe('validateSubmissionInput - text', () => {
  it('accepts text of exactly MAX_TEXT_CHARS characters', () => {
    expect(text('a'.repeat(MAX_TEXT_CHARS))).toEqual({ ok: true });
  });

  it('rejects text of MAX_TEXT_CHARS + 1 characters', () => {
    const r = text('a'.repeat(MAX_TEXT_CHARS + 1));
    expect(r.ok).toBe(false);
  });

  it('rejects empty text', () => {
    const r = text('');
    expect(r.ok).toBe(false);
  });

  it('accepts whitespace-only text (implementation only checks length >= 1)', () => {
    expect(text('   \n\t')).toEqual({ ok: true });
  });
});

describe('validateSubmissionInput - file extension', () => {
  it.each(ALLOWED_EXTENSIONS)('accepts %s files', (ext) => {
    expect(file(`sample${ext}`)).toEqual({ ok: true });
  });

  it('matches extensions case-insensitively', () => {
    expect(file('MAIN.PY')).toEqual({ ok: true });
    expect(file('App.Java')).toEqual({ ok: true });
  });

  it.each([
    'a.exe', 'a.txt', 'a.md', 'a.json', 'a.sh', 'a.zip',
    'Makefile', '.env', 'code.py.exe',
  ])('rejects %s and lists allowed types in the error', (name) => {
    const r = file(name);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      for (const ext of ALLOWED_EXTENSIONS) expect(r.error).toContain(ext);
    }
  });
});

describe('validateSubmissionInput - file size', () => {
  it('accepts a file of exactly MAX_FILE_BYTES (1 MB)', () => {
    expect(MAX_FILE_BYTES).toBe(1_048_576);
    expect(file('a.ts', MAX_FILE_BYTES)).toEqual({ ok: true });
  });

  it('rejects a file of MAX_FILE_BYTES + 1 bytes', () => {
    expect(file('a.ts', MAX_FILE_BYTES + 1).ok).toBe(false);
  });

  it('accepts a 0-byte file (implementation has no minimum size)', () => {
    expect(file('a.ts', 0)).toEqual({ ok: true });
  });
});

describe('detectLanguage', () => {
  it.each([
    ['a.py', 'python'],
    ['a.ts', 'typescript'],
    ['A.JS', 'javascript'],
    ['main.rs', 'rust'],
    ['x.cs', 'csharp'],
  ])('maps %s to %s', (name, lang) => {
    expect(detectLanguage(name)).toBe(lang);
  });

  it("returns 'unknown' for null, undefined, and unrecognized files", () => {
    expect(detectLanguage(null)).toBe('unknown');
    expect(detectLanguage(undefined)).toBe('unknown');
    expect(detectLanguage('notes.txt')).toBe('unknown');
  });
});
