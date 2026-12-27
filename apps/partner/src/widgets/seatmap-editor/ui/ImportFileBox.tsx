'use client';
// 가져올 파일을 끌어 놓거나 고르는 상자. 모양은 이미지 올리기(CMP-069 MediaUploader)의 상자와 같다. 고른 뒤에는 파일 이름과 크기를 보인다.
// 파일 이름은 이 화면의 글자로만 쓰고 서버로 보내지 않는다(seat-hold ASVS 5.4.1).
import { useRef } from 'react';
import { IMPORT_EXTENSION, IMPORT_MAX_BYTES, type ImportFormat } from '../model/import-check';

const KB = 1024;
const MB = KB * KB;
const sizeText = (bytes: number) => (bytes < MB ? `${Math.ceil(bytes / KB).toLocaleString('ko-KR')}KB` : `${(bytes / MB).toFixed(1)}MB`);

const BORDER = { idle: '1.5px dashed var(--border-input)', over: '1.5px dashed var(--border-primary)', picked: '1.5px solid var(--border)', error: '1.5px dashed var(--danger)' } as const;

interface ImportFileBoxProps {
  format: ImportFormat;
  file: File | null;
  isDragOver: boolean;
  /** 고른 파일을 받지 못한 까닭 글의 id */
  errorId: string | undefined;
  disabled: boolean;
  onPick: (file: File) => void;
}

export function ImportFileBox({ format, file, isDragOver, errorId, disabled, onPick }: ImportFileBoxProps) {
  const input = useRef<HTMLInputElement>(null);
  const extension = IMPORT_EXTENSION[format];
  const state = isDragOver ? 'over' : file ? 'picked' : errorId ? 'error' : 'idle';
  return (
    <div className="row wrap" style={{ gap: 12, padding: '16px', border: BORDER[state], borderRadius: 'var(--r-lg)', background: isDragOver ? 'var(--primary-subtle)' : 'var(--surface-muted)' }}>
      <i className={`ic ic-24 muted ${file ? 'ic-doc' : 'ic-upload'}`} aria-hidden="true" />
      <div className="col grow" style={{ gap: 2, minWidth: 160 }} role="status">
        <span className="t-sm fw-b" style={{ overflowWrap: 'anywhere' }}>
          {file ? file.name : `${format} 파일을 여기에 끌어 놓으세요`}
        </span>
        <span className="t-xs muted">{file ? sizeText(file.size) : `${extension} 파일 하나, ${IMPORT_MAX_BYTES / MB}MB까지. 압축 파일은 받지 않습니다`}</span>
      </div>
      {/* 값을 비워 두어야 같은 이름의 고친 파일을 다시 골라도 고른 것으로 안다 */}
      <input
        ref={input}
        id="import-file"
        className="sr-only"
        type="file"
        accept={extension}
        disabled={disabled}
        tabIndex={-1}
        aria-hidden="true"
        onChange={(e) => {
          const picked = e.currentTarget.files?.[0];
          e.currentTarget.value = '';
          if (picked) onPick(picked);
        }}
      />
      <button className="btn btn-outline btn-sm" type="button" disabled={disabled} aria-describedby={errorId} onClick={() => input.current?.click()}>
        {file ? '다른 파일 고르기' : '파일 고르기'}
      </button>
    </div>
  );
}
