// SCR-030 감사 체크포인트 탭. 만들기는 commander만 한다.
import { checkpointReasonText } from '@/entities/audit-entry';
import { countText } from '@/shared/lib/count';
import { kstDateTime } from '@/shared/lib/kst';
import type { AuditCheckpoints, CheckpointRow, Verification } from '../model/use-audit-checkpoints';

function VerifyCell({ checkpoint, result, onVerify }: { checkpoint: CheckpointRow; result: Verification | undefined; onVerify(checkpointId: string): void }) {
  return (
    <span className="row wrap" style={{ gap: 6 }}>
      <button className="btn btn-outline btn-sm" type="button" disabled={result === 'checking'} onClick={() => onVerify(checkpoint.checkpointId)}>
        {result === 'checking' ? '검증 중…' : '검증'}
      </button>
      {result === 'valid' ? <span className="badge badge-success">통과</span> : null}
      {typeof result === 'object' ? (
        <span className="col" style={{ gap: 2 }} role="alert">
          <span className="badge badge-danger">실패</span>
          {result.reasons.map((reason) => (
            <span className="t-xs" key={reason}>
              {reason}
            </span>
          ))}
        </span>
      ) : null}
      {result === 'unread' ? (
        <span className="t-xs" role="alert" style={{ color: 'var(--danger)' }}>
          검증 결과를 받지 못했습니다
        </span>
      ) : null}
    </span>
  );
}

function CheckpointTable({ audit }: { audit: AuditCheckpoints }) {
  return (
    <div className="table-wrap table-scroll">
      <table className="table dense" style={{ minWidth: 560 }}>
        <thead>
          <tr>
            <th scope="col">만든 시각</th>
            <th scope="col">봉한 기록 번호</th>
            <th scope="col">사유</th>
            <th scope="col">검증</th>
          </tr>
        </thead>
        <tbody>
          {audit.checkpoints.map((cp) => (
            <tr key={cp.checkpointId}>
              <td className="cmd-nowrap">{kstDateTime(cp.createdAt)}</td>
              <td className="cmd-nowrap">
                {cp.fromSeq}~{cp.toSeq}
              </td>
              <td>{checkpointReasonText(cp.reason)}</td>
              <td>
                <VerifyCell checkpoint={cp} result={audit.verifications[cp.checkpointId]} onVerify={(id) => void audit.verify(id)} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function AuditCheckpointsTab({ audit, canCheckpoint, busy }: { audit: AuditCheckpoints; canCheckpoint: boolean; busy: boolean }) {
  const { checkpoints, isKnown, isError, checkpointReason, createError } = audit;
  return (
    <div className="cmd-audit">
      <section className="widget" aria-labelledby="h-cp">
        <div className="widget-head">
          <h2 className="t-sm fw-b" id="h-cp">
            감사 체크포인트 {countText(isKnown, checkpoints.length)}
          </h2>
          <button className="actions btn btn-outline btn-sm" type="button" onClick={audit.reload}>
            목록 새로 고침
          </button>
        </div>
        <div className="widget-body">
          <p className="t-sm muted">
            감사 기록을 묶음마다 봉인한 목록입니다. [검증]을 누르면 지금 저장된 기록으로 봉인을 다시 계산해, 봉한 뒤에 누가 기록을 고치거나 지우거나 끼워 넣지 않았는지 확인합니다. 명령을 실행할 때마다 저절로 하나씩 생깁니다.
          </p>
          {isError ? (
            <div className="banner banner-danger" role="alert">
              <div className="banner-body">감사 체크포인트를 불러오지 못했습니다.</div>
              <button className="btn btn-outline btn-sm" type="button" onClick={audit.reload}>
                다시 시도
              </button>
            </div>
          ) : null}
          {!isKnown && !isError ? (
            <p className="t-sm muted" role="status">
              불러오는 중…
            </p>
          ) : null}
          {isKnown && checkpoints.length === 0 ? <p className="t-sm muted">체크포인트가 없습니다.</p> : null}
          {checkpoints.length > 0 ? <CheckpointTable audit={audit} /> : null}
        </div>
      </section>
      <section className="widget" aria-labelledby="h-cp-new">
        <div className="widget-head">
          <h2 className="t-sm fw-b" id="h-cp-new">
            체크포인트 만들기
          </h2>
        </div>
        <form
          className="widget-body"
          onSubmit={(e) => {
            e.preventDefault();
            void audit.createCheckpoint();
          }}
        >
          <p className="t-sm muted">마지막 체크포인트 뒤부터 지금까지의 감사 기록을 한 묶음으로 봉합니다. 큰 장애나 분쟁 뒤에 '이 시점까지의 기록은 이대로였다'고 남기고 싶을 때 씁니다.</p>
          {canCheckpoint ? (
            <>
              <label className="field" htmlFor="cp-reason">
                <span className="label">사유(필수)</span>
                <input id="cp-reason" className="input" maxLength={500} value={checkpointReason} onChange={(e) => audit.setCheckpointReason(e.currentTarget.value)} />
              </label>
              {createError ? (
                <p className="error-msg" role="alert">
                  {createError}
                </p>
              ) : null}
              <button className="btn btn-primary" type="submit" style={{ alignSelf: 'flex-start' }} disabled={busy || checkpointReason.trim() === ''}>
                체크포인트 만들기
              </button>
            </>
          ) : (
            <p className="t-sm">총괄 책임자만 만들 수 있습니다.</p>
          )}
        </form>
      </section>
    </div>
  );
}
