// SCR-071 증거 묶음 하나: 상태와 해시, 내용 열람, 내보내기, 보존.
import { useState } from 'react';
import type { EvidenceBundle, EvidenceBundleSummary } from '@peaket/api-client/model';
import { CopyButton, shortHash } from '@/entities/fraud-case';
import { StaffName } from '@/features/staff-name';
import { kstDate, kstDateTime } from '@/shared/lib/kst';
import { bundleStatusText, custodyText, holdReasonText } from '../model/evidence-labels';
import { workbenchProblem } from '../model/investigation-case';
import { investigations, type CaseDesk } from '../model/use-case-desk';
import { BundleExportForm } from './BundleExportForm';
import { BundleHoldPanel } from './BundleHoldPanel';

export interface BundleCardProps {
  bundle: EvidenceBundleSummary;
  desk: CaseDesk;
  isPhone: boolean;
}

export function BundleCard({ bundle, desk, isPhone }: BundleCardProps) {
  const [contents, setContents] = useState<EvidenceBundle | null>(null);
  const [isOpening, setOpening] = useState(false);
  const [error, setError] = useState('');
  const isDisposed = bundle.status === 'DISPOSED';
  const isSealed = bundle.status === 'SEALED';

  /** 열람할 때마다 관리 연속성 기록에 남으므로 누를 때만 읽는다 */
  const open = async () => {
    setError('');
    setOpening(true);
    try {
      const { getOpsEvidenceBundle } = await investigations();
      setContents((await getOpsEvidenceBundle(bundle.bundleId ?? '')).data);
    } catch (e) {
      setError(workbenchProblem(e));
    } finally {
      setOpening(false);
    }
  };

  return (
    <section className="card-flat pad col" style={{ gap: 10 }} aria-label={`증거 묶음 ${kstDate(bundle.createdAt)}`}>
      <div className="row between wrap" style={{ gap: 6 }}>
        <span className="t-sm fw-b">{kstDateTime(bundle.createdAt)}</span>
        <span className={isSealed ? 'badge badge-success' : 'badge'}>{isSealed ? <i className="ic ic-lock" aria-hidden="true" /> : null}{bundleStatusText(bundle.status)}</span>
      </div>
      <p className="t-xs muted">보존 이유 {holdReasonText(bundle.holdReason)}{bundle.holdEndedAt ? ` · ${kstDate(bundle.holdEndedAt)} 보존 끝` : ''}</p>
      {bundle.manifestSha256 ? <p className="row t-xs" style={{ gap: 4, alignItems: 'center' }}><span className="muted">묶음 해시</span><span className="hash">{shortHash(bundle.manifestSha256)}</span><CopyButton value={bundle.manifestSha256} what="증거 묶음 해시" /></p> : null}
      {isDisposed || isPhone ? null : contents ? (
        <button className="btn btn-text btn-sm" type="button" style={{ alignSelf: 'flex-start' }} onClick={() => setContents(null)}>내용 접기</button>
      ) : (
        <div className="col" style={{ gap: 2 }}>
          <button className="btn btn-outline btn-sm" type="button" disabled={isOpening} style={{ alignSelf: 'flex-start' }} onClick={() => void open()}>{isOpening ? '여는 중…' : '내용 열람'}</button>
          <span className="hint">열람하면 관리 연속성 기록에 남습니다</span>
        </div>
      )}
      {error ? <p className="error-msg" role="alert">{error}</p> : null}
      {contents ? <BundleContents contents={contents} /> : null}
      {isSealed && !isPhone ? <BundleExportForm bundleId={bundle.bundleId ?? ''} desk={desk} /> : null}
      {isDisposed ? null : <BundleHoldPanel bundle={bundle} desk={desk} isPhone={isPhone} />}
    </section>
  );
}

function BundleContents({ contents }: { contents: EvidenceBundle }) {
  const files = contents.files ?? [];
  return (
    <div className="col" style={{ gap: 10 }}>
      <div className="table-wrap table-scroll">
        <table className="table dense" style={{ minWidth: 440 }}>
          <caption className="sr-only">증거 묶음 파일</caption>
          <thead><tr><th scope="col">파일</th><th scope="col" className="r">크기</th><th scope="col">SHA-256</th></tr></thead>
          <tbody>
            {files.map((f) => (
              <tr key={f.name}>
                <td className="mono t-xs">{f.name}</td>
                <td className="r">{(f.sizeBytes ?? 0).toLocaleString('ko-KR')}바이트</td>
                <td><span className="row" style={{ gap: 2, alignItems: 'center' }}><span className="hash">{shortHash(f.sha256 ?? '')}</span><CopyButton value={f.sha256 ?? ''} what={`${f.name} 해시`} /></span></td>
              </tr>
            ))}
            {files.length === 0 ? <tr><td colSpan={3} className="muted">아직 파일이 없습니다. 봉인되면 보입니다</td></tr> : null}
          </tbody>
        </table>
      </div>
      <h4 className="eyebrow">관리 연속성 기록</h4>
      <ol className="timeline">
        {(contents.custody ?? []).map((c) => (
          <li className="tl-item" key={c.seq}>
            <span className="tl-dot ok" />
            <span className="col" style={{ gap: 2, minWidth: 0 }}>
              <span className="t-sm">{custodyText(c.action)}</span>
              {c.reason ? <span className="t-xs fraud-prose">{c.reason}</span> : null}
              <span className="t-xs muted">{kstDateTime(c.occurredAt)} · {c.actorId ? <StaffName accountId={c.actorId} /> : '시스템'}</span>
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}
