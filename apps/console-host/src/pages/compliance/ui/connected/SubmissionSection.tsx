// SCR-032 자료 요청의 제출 파일과 제출 기록(d5 §7.5, control-tower §9 P7·P8).
import { useState } from 'react';
import { kstExact } from '@/shared/lib/kst';
import { fromKstInput } from '@/shared/lib/kst-input';
import type { DocumentRow } from '../../model/compliance';
import { obj, text } from '../../model/raw-values';
import { DocumentList } from './DocumentList';

export interface SubmissionDraftInput {
  submittedAt: string;
  recipient: string;
  channel: string;
  fileSha256: string;
}

function SubmissionForm({ busy, onSubmit }: { busy: boolean; onSubmit(draft: SubmissionDraftInput): void }) {
  const [draft, setDraft] = useState<SubmissionDraftInput>({ submittedAt: '', recipient: '', channel: '', fileSha256: '' });
  const put = (change: Partial<SubmissionDraftInput>) => setDraft((prev) => ({ ...prev, ...change }));
  return (
    <form
      className="col"
      style={{ gap: 10 }}
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit({ ...draft, fileSha256: draft.fileSha256.trim().toLowerCase(), submittedAt: fromKstInput(draft.submittedAt) ?? '' });
      }}
    >
      <div className="legal-form-row">
        <label className="field">
          <span className="label">제출 일시(KST)</span>
          <input className="input" type="datetime-local" value={draft.submittedAt} disabled={busy} onChange={(e) => put({ submittedAt: e.target.value })} />
        </label>
        <label className="field">
          <span className="label">받는 기관</span>
          <input className="input" maxLength={200} value={draft.recipient} disabled={busy} onChange={(e) => put({ recipient: e.target.value })} />
        </label>
        <label className="field">
          <span className="label">낸 방법</span>
          <input className="input" maxLength={200} value={draft.channel} disabled={busy} onChange={(e) => put({ channel: e.target.value })} />
        </label>
      </div>
      <label className="field">
        <span className="label">기관에 낸 파일의 SHA-256</span>
        <input className="input mono" value={draft.fileSha256} disabled={busy} spellCheck={false} onChange={(e) => put({ fileSha256: e.target.value })} />
        <span className="hint">위 제출 파일의 값과 같아야 기록됩니다. 다르면 승인된 파일을 다시 내려받아 주세요.</span>
      </label>
      <div>
        <button className="btn btn-primary" type="submit" disabled={busy}>
          제출 기록
        </button>
      </div>
    </form>
  );
}

export interface SubmissionSectionProps {
  request: Record<string, unknown>;
  files: readonly DocumentRow[];
  canSubmit: boolean;
  busy: boolean;
  downloadingId?: string | null;
  onDownload(doc: DocumentRow): void;
  onSubmit(draft: SubmissionDraftInput): void;
}

export function SubmissionSection({ request, files, canSubmit, busy, downloadingId, onDownload, onSubmit }: SubmissionSectionProps) {
  const submission = obj(request.submission);
  return (
    <section className="legal-section" aria-labelledby="request-submit-h">
      <h4 className="t-sm fw-b" id="request-submit-h">
        제출 파일·기록
      </h4>
      {files.length === 0 ? <p className="t-sm muted">승인 뒤에 제출 파일이 생깁니다.</p> : <DocumentList documents={files} downloadingId={downloadingId} onDownload={onDownload} isHashShown />}
      {text(submission.fileSha256) ? (
        <dl className="legal-facts t-sm">
          <dt>제출 일시</dt>
          <dd>{kstExact(text(submission.submittedAt))}</dd>
          <dt>받은 기관</dt>
          <dd>{text(submission.recipient)}</dd>
          <dt>낸 방법</dt>
          <dd>{text(submission.channel)}</dd>
          <dt>낸 파일 SHA-256</dt>
          <dd className="mono t-xs legal-hash">{text(submission.fileSha256)}</dd>
        </dl>
      ) : null}
      {canSubmit ? <SubmissionForm busy={busy} onSubmit={onSubmit} /> : null}
    </section>
  );
}
