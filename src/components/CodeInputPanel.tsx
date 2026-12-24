import { useRef, useState } from 'react';
import type { DragEvent } from 'react';
import {
  ALLOWED_EXTENSIONS,
  MAX_TEXT_CHARS,
  validateSubmissionInput,
} from '../lib/validation';

export type CodeInputValue =
  | { mode: 'paste'; text: string; valid: boolean }
  | { mode: 'file'; file: File | null; valid: boolean };

interface Props {
  disabled?: boolean | undefined;
  onChange: (value: CodeInputValue) => void;
}

export function PasteEditor({
  text,
  disabled,
  onTextChange,
}: {
  text: string;
  disabled?: boolean | undefined;
  onTextChange: (t: string) => void;
}) {
  const over = text.length > MAX_TEXT_CHARS;
  return (
    <div>
      <textarea
        aria-label="Code"
        value={text}
        disabled={disabled}
        onChange={(e) => onTextChange(e.target.value)}
        spellCheck={false}
        placeholder="Paste your code here"
        style={{
          width: '100%',
          boxSizing: 'border-box',
          minHeight: '18rem',
          fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
          fontSize: '0.9rem',
          padding: '0.5rem',
          border: `1px solid ${over ? '#c00' : '#aaa'}`,
          borderRadius: 4,
        }}
      />
      <div
        style={{ textAlign: 'right', fontSize: '0.85rem', color: over ? '#c00' : '#555' }}
        aria-live="polite"
      >
        {text.length.toLocaleString('en-US')} / {MAX_TEXT_CHARS.toLocaleString('en-US')}
      </div>
      {over && (
        <div role="alert" style={{ color: '#c00' }}>
          Code exceeds the {MAX_TEXT_CHARS.toLocaleString('en-US')} character limit.
        </div>
      )}
    </div>
  );
}

export function FileUploadDropzone({
  file,
  disabled,
  onFile,
}: {
  file: File | null;
  disabled?: boolean | undefined;
  onFile: (f: File | null) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);

  const accept = (f: File | undefined) => {
    if (!f) return;
    const result = validateSubmissionInput({ kind: 'file', name: f.name, size: f.size });
    if (result.ok) {
      setError(null);
      onFile(f);
    } else {
      setError(result.error);
      onFile(null);
    }
  };

  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(false);
    if (!disabled) accept(e.dataTransfer.files?.[0]);
  };

  return (
    <div>
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        style={{
          border: `2px dashed ${dragging ? '#0972d3' : '#999'}`,
          borderRadius: 6,
          padding: '2rem 1rem',
          textAlign: 'center',
          background: dragging ? '#f0f7ff' : undefined,
        }}
      >
        <p style={{ margin: '0 0 0.5rem' }}>Drag and drop a code file here, or</p>
        <button type="button" disabled={disabled} onClick={() => inputRef.current?.click()}>
          Choose file
        </button>
        <input
          ref={inputRef}
          type="file"
          accept={ALLOWED_EXTENSIONS.join(',')}
          hidden
          onChange={(e) => {
            accept(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
        <p style={{ fontSize: '0.8rem', color: '#555', marginBottom: 0 }}>
          {ALLOWED_EXTENSIONS.join(' ')} (max 1 MB)
        </p>
      </div>
      {file && (
        <p>
          Selected: <strong>{file.name}</strong> ({file.size.toLocaleString('en-US')} bytes)
        </p>
      )}
      {error && (
        <div role="alert" style={{ color: '#c00' }}>
          {error}
        </div>
      )}
    </div>
  );
}

export default function CodeInputPanel({ disabled, onChange }: Props) {
  const [mode, setMode] = useState<'paste' | 'file'>('paste');
  const [text, setText] = useState('');
  // The selected file stays in state so a failed upload can be retried.
  const [file, setFile] = useState<File | null>(null);

  const emitPaste = (t: string) => {
    setText(t);
    onChange({
      mode: 'paste',
      text: t,
      valid: validateSubmissionInput({ kind: 'text', text: t }).ok,
    });
  };
  const emitFile = (f: File | null) => {
    setFile(f);
    onChange({ mode: 'file', file: f, valid: f !== null });
  };
  const switchMode = (m: 'paste' | 'file') => {
    setMode(m);
    if (m === 'paste') emitPaste(text);
    else emitFile(file);
  };

  return (
    <div>
      <div role="tablist" style={{ display: 'flex', gap: '0.5rem', marginBottom: '0.5rem' }}>
        {(['paste', 'file'] as const).map((m) => (
          <button
            key={m}
            type="button"
            role="tab"
            aria-selected={mode === m}
            disabled={disabled}
            onClick={() => switchMode(m)}
            style={{ fontWeight: mode === m ? 700 : 400 }}
          >
            {m === 'paste' ? 'Paste code' : 'Upload file'}
          </button>
        ))}
      </div>
      {mode === 'paste' ? (
        <PasteEditor text={text} disabled={disabled} onTextChange={emitPaste} />
      ) : (
        <FileUploadDropzone file={file} disabled={disabled} onFile={emitFile} />
      )}
    </div>
  );
}
