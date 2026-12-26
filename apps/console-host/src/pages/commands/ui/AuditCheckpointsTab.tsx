// SCR-030 감사 체크포인트 탭. 만들기는 commander만 한다.
import { countText } from '@/shared/lib/count';
import type { ConsoleLayoutKind } from '../model/command-form';
import { formatKstDateTime } from '../model/commands';
import type { AuditCheckpoints } from '../model/use-audit-checkpoints';

export interface AuditCheckpointsTabProps {
  audit: AuditCheckpoints;
  layout: ConsoleLayoutKind;
  canCheckpoint: boolean;
  busy: boolean;
}

export function AuditCheckpointsTab({ audit, layout, canCheckpoint, busy }: AuditCheckpointsTabProps) {
  const { checkpoints, isKnown, verifications, checkpointReason } = audit;
  return (
    <div className="grid-12" style={{ rowGap: 16, alignItems: 'start', marginTop: 16 }}>
      <div className={`${layout === 'phone' ? 'span-12' : 'span-7'} col`} style={{ gap: 16 }}>
        <section className="widget" aria-labelledby="h-cp">
          <div className="widget-head">
            <h2 className="t-sm fw-b" id="h-cp">감사 체크포인트 {countText(isKnown, checkpoints.length)}</h2>
            <button className="btn btn-outline" type="button" onClick={audit.reload}>새로 고침</button>
          </div>
          <table className="table" style={{ marginTop: 12 }}>
            <thead>
              <tr><th>만든 시각</th><th>구간</th><th>사유</th><th>검증</th></tr>
            </thead>
            <tbody>
              {checkpoints.map((cp) => {
                const v = verifications[cp.checkpointId];
                return (
                  <tr key={cp.checkpointId}>
                    <td className="t-xs">{formatKstDateTime(cp.createdAt)}</td>
                    <td className="t-xs">{cp.fromSeq}–{cp.toSeq}</td>
                    <td className="t-xs">{cp.reason}</td>
                    <td>
                      <button className="btn btn-ghost" type="button" onClick={() => void audit.verify(cp.checkpointId)}>검증</button>
                      {v ? <span className={`badge badge-${v.valid ? 'success' : 'danger'}`} style={{ marginLeft: 6 }}>{v.valid ? '통과' : '실패'}</span> : null}
                    </td>
                  </tr>
                );
              })}
              {checkpoints.length === 0 ? <tr><td colSpan={4} className="t-sm muted">{isKnown ? '체크포인트가 없습니다.' : '체크포인트를 아직 받지 못했습니다.'}</td></tr> : null}
            </tbody>
          </table>
        </section>
      </div>
      <div className={`${layout === 'phone' ? 'span-12' : 'span-5'} col`} style={{ gap: 16 }}>
        <section className="widget" aria-labelledby="h-cp-new">
          <div className="widget-head"><h2 className="t-sm fw-b" id="h-cp-new">체크포인트 만들기</h2></div>
          <p className="t-xs muted" style={{ marginTop: 8 }}>마지막 체크포인트 뒤부터 지금 감사 체인 머리까지를 SHA-256 루트로 묶습니다. commander만 만들 수 있습니다.</p>
          <label className="t-sm" htmlFor="cp-reason">사유</label>
          <input id="cp-reason" className="input" value={checkpointReason} onChange={(e) => audit.setCheckpointReason(e.currentTarget.value)} disabled={!canCheckpoint} />
          <button className="btn btn-primary" type="button" style={{ marginTop: 8 }} disabled={busy || !canCheckpoint || checkpointReason.trim() === ''} onClick={() => void audit.createCheckpoint()}>
            체크포인트 만들기
          </button>
        </section>
      </div>
    </div>
  );
}
