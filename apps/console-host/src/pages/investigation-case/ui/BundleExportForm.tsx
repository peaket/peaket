// SCR-071 증거 묶음 내보내기 셋(forensic-replay §6.7.7). 기관 제출은 서버가 자료 요청에 파일을 붙이고, 나머지 둘은 내려받는다.
import { useId, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import type { EvidenceExportCreate } from '@peaket/api-client/model';
import { COMPLAINT_NOTE, EXPORT_KINDS, EXPORT_KIND_LABEL } from '@/entities/fraud-case';
import { exportBody, exportContentType, exportFilename, exportIssue, uuidIn, type ExportKind } from '../model/investigation-case';
import { investigations, type CaseDesk } from '../model/use-case-desk';

export interface BundleExportFormProps {
  bundleId: string;
  desk: CaseDesk;
}

/** 내보낸 결과. 내려받은 파일 이름이거나, 자료 요청에 붙였다는 뜻이다 */
type Exported = { kind: 'AUTHORITY' } | { kind: 'PROMOTER' | 'COMPLAINT'; filename: string };

/** blob을 만들어 브라우저 내려받기로 넘긴다 */
function startDownload(data: unknown, type: string, filename: string) {
  const url = URL.createObjectURL(new Blob([typeof data === 'string' ? data : JSON.stringify(data)], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function BundleExportForm({ bundleId, desk }: BundleExportFormProps) {
  const id = useId();
  const [kind, setKind] = useState<ExportKind>('PROMOTER');
  const [requestText, setRequestText] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [exported, setExported] = useState<Exported | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setExported(null);
    const dataRequestId = kind === 'AUTHORITY' ? uuidIn(requestText) : undefined;
    const issue = exportIssue(kind, reason, dataRequestId);
    if (issue) return setError(issue);
    setError('');
    const body = exportBody(kind, reason, dataRequestId) as unknown as EvidenceExportCreate;
    const result = await desk.run(async (send) => {
      const { createOpsEvidenceBundleExport } = await investigations();
      return send(['export', bundleId, body], (key) => createOpsEvidenceBundleExport(bundleId, body, { headers: { 'Idempotency-Key': key } }));
    });
    if (!result.isDone) return setError(result.message);
    if (kind === 'AUTHORITY') return setExported({ kind });
    const filename = exportFilename(kind, (result.value.headers as Headers).get('content-disposition'), desk.caseId);
    startDownload(result.value.data, exportContentType(kind), filename);
    setExported({ kind, filename });
  };

  return (
    <form className="col" style={{ gap: 8 }} aria-label="증거 묶음 내보내기" onSubmit={(e) => void submit(e)}>
      <label className="field">
        <span className="label">내보내기</span>
        <select
          className="input input-sm"
          value={kind}
          onChange={(e) => {
            setKind(e.target.value as ExportKind);
            setExported(null);
          }}
        >
          {EXPORT_KINDS.map((k) => <option key={k} value={k}>{EXPORT_KIND_LABEL[k]}</option>)}
        </select>
      </label>
      {kind === 'AUTHORITY' ? (
        <div className="field">
          <label className="label" htmlFor={`${id}-q`}>자료 요청 번호(필수)</label>
          <input className="input input-sm" id={`${id}-q`} aria-describedby={`${id}-qh`} value={requestText} onChange={(e) => setRequestText(e.target.value)} />
          <span className="hint" id={`${id}-qh`}><Link to="/compliance?tab=requests">법정 조치</Link>에서 승인된 자료 요청의 번호를 붙여 넣으세요. 그 요청의 범위만 제출 파일에 들어갑니다</span>
        </div>
      ) : null}
      <label className="field">
        <span className="label">내보내기 사유(필수)</span>
        <input className="input input-sm" maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      {error ? <p className="error-msg" role="alert">{error}</p> : null}
      <button className="btn btn-outline btn-sm" type="submit" disabled={desk.isBusy} style={{ alignSelf: 'flex-start' }}><i className="ic ic-download" aria-hidden="true" />내보내기</button>
      {exported ? <ExportedNotice exported={exported} /> : null}
    </form>
  );
}

function ExportedNotice({ exported }: { exported: Exported }) {
  if (exported.kind === 'AUTHORITY') {
    return (
      <div className="banner banner-success" role="status">
        <div className="banner-body">제출 파일을 그 자료 요청에 붙였습니다. <Link to="/compliance?tab=requests">법정 조치</Link>에서 파일을 확인하고 제출을 기록해 주세요</div>
      </div>
    );
  }
  return (
    <div className="banner banner-success" role="status">
      <div className="banner-body col" style={{ gap: 2 }}>
        <span>내려받음 {exported.filename}</span>
        {exported.kind === 'COMPLAINT' ? <span className="t-xs">{COMPLAINT_NOTE}</span> : null}
      </div>
    </div>
  );
}
