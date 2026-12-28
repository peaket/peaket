// SCR-032 법정 문서 목록과 원본 올리기 칸. 통보와 자료 요청이 함께 쓴다.
import { useState } from 'react';
import { kstExact } from '@/shared/lib/kst';
import type { DocumentRow } from '../../model/compliance';
import { CopyButton } from './CopyButton';

export interface DocumentListProps {
  documents: readonly DocumentRow[];
  /** 내려받는 중인 문서 */
  downloadingId?: string | null;
  onDownload(doc: DocumentRow): void;
  /** 기관에 내는 파일은 SHA-256을 옮겨 적어야 해서 전체를 보인다 */
  isHashShown?: boolean;
}

function sizeText(bytes: number | null): string {
  if (bytes === null) return '';
  return bytes < 1024 * 1024 ? ` · ${Math.max(1, Math.round(bytes / 1024)).toLocaleString('ko-KR')}KB` : ` · ${(bytes / 1024 / 1024).toFixed(1)}MB`;
}

export function DocumentList({ documents, downloadingId = null, onDownload, isHashShown = false }: DocumentListProps) {
  return (
    <ul className="legal-documents">
      {documents.map((doc) => (
        <li key={doc.documentId}>
          <div className="row between wrap" style={{ gap: 8 }}>
            <span className="col" style={{ gap: 2 }}>
              <span className="t-sm fw-b">{doc.label}</span>
              <span className="t-xs muted">
                {doc.scan}
                {sizeText(doc.sizeBytes)}
                {doc.uploadedAt ? ` · ${kstExact(doc.uploadedAt)}` : ''}
              </span>
            </span>
            {doc.isClean ? (
              <button className="btn btn-outline btn-sm" type="button" aria-label={`${doc.label} 내려받기`} disabled={downloadingId !== null} onClick={() => onDownload(doc)}>
                {downloadingId === doc.documentId ? '내려받는 중…' : '내려받기'}
              </button>
            ) : (
              <span className="t-xs muted">내려받을 수 없습니다</span>
            )}
          </div>
          {isHashShown && doc.sha256 ? (
            <div className="row between wrap" style={{ gap: 8 }}>
              <span className="t-xs mono legal-hash">SHA-256 {doc.sha256}</span>
              <CopyButton value={doc.sha256} label={`${doc.label} SHA-256`} />
            </div>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

export interface OriginalUploadProps<K extends string> {
  /** 올릴 수 있는 종류. 하나뿐이면 고르는 칸을 두지 않는다 */
  kinds: readonly { value: K; label: string }[];
  busy: boolean;
  onUpload(kind: K, file: File): void;
}

export function OriginalUpload<K extends string>({ kinds, busy, onUpload }: OriginalUploadProps<K>) {
  const [kind, setKind] = useState(kinds[0]!.value);
  return (
    <div className="col" style={{ gap: 6 }}>
      <div className="legal-form-row">
        {kinds.length > 1 ? (
          <label className="field">
            <span className="label">올릴 문서</span>
            <select className="input" value={kind} disabled={busy} onChange={(e) => setKind(e.target.value as K)}>
              {kinds.map((k) => (
                <option key={k.value} value={k.value}>
                  {k.label}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <label className="field">
          <span className="label">원본 올리기</span>
          <input
            className="input legal-file"
            type="file"
            accept="application/pdf,.pdf"
            disabled={busy}
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) onUpload(kind, file);
              // 거절된 파일을 고쳐 같은 이름으로 다시 골라도 바뀐 것으로 알게 비운다
              e.target.value = '';
            }}
          />
        </label>
      </div>
      <p className="hint">PDF만, 한 파일 20MB까지 받습니다. 악성 코드 검사에서 위협이 없다고 나온 파일만 내려받을 수 있습니다.</p>
    </div>
  );
}
