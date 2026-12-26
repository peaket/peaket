// SCR-049 ④ 고른 지급 묶음의 상세와 승인·반려·포트원 실행 기록 단추. 단추는 확인 창만 열고, 보내는 일은 model의 훅이 한다.
import { formatKst, statusLabel, won, type ApprovalRow } from '../model/settlement-payout';
import { problemText } from '../model/payout-problem';
import type { BatchDecision } from '../model/use-batch-decision';
import type { PayoutRead } from '../model/use-payout-read';
import type { PortoneExecution } from '../model/use-portone-execution';

/** 상세를 아직 그릴 수 없을 때의 까닭 */
function detailStatus({ detailError, batchId }: PayoutRead): string {
  if (detailError) return problemText(detailError);
  return batchId ? '묶음 상세를 불러오는 중…' : '왼쪽에서 지급 묶음을 고르세요.';
}

function requesterText({ selectedApproval, approvalsHidden }: PayoutRead): string {
  if (selectedApproval) return `${selectedApproval.requestedBy?.role ?? 'operator'} · ${formatKst(selectedApproval.requestedAt)}`;
  return approvalsHidden ? '볼 수 없음' : '—';
}

function approvalText({ selectedApproval, approvalsHidden }: PayoutRead): string {
  if (approvalsHidden) return '승인 상태는 operator·commander만 봅니다';
  const isApproved = selectedApproval?.status === 'APPROVED' || selectedApproval?.status === 'EXECUTING';
  return isApproved ? '완료' : '아직 없음';
}

function approveHint(approve: boolean, approval: ApprovalRow | undefined): string {
  if (!approve) return '지급 묶음 승인은 commander가 합니다.';
  if (!approval?.canApprove) return '요청자 본인은 승인할 수 없습니다. 다른 commander가 승인합니다.';
  return '승인 직전에 admin 재인증(비밀번호·인증 앱·패스키)을 받습니다.';
}

export interface BatchDetailPanelProps {
  payouts: PayoutRead;
  approve: boolean;
  write: boolean;
  busy: boolean;
  decision: BatchDecision;
  portone: PortoneExecution;
}

export function BatchDetailPanel({ payouts, approve, write, busy, decision, portone }: BatchDetailPanelProps) {
  const { detail, selectedApproval, isStale } = payouts;
  const isDecisionOff = !approve || !selectedApproval?.canApprove || busy || isStale;
  return (
    <section className="widget" aria-labelledby="h-detail">
      <div className="widget-head">
        <h2 className="t-sm fw-b" id="h-detail">묶음 상세</h2>
        {selectedApproval ? <span className="badge">{statusLabel(selectedApproval.status)}</span> : null}
      </div>
      <div className="widget-body col" style={{ gap: 10 }}>
        {!detail ? <p className="t-sm muted" role="status">{detailStatus(payouts)}</p> : (
          <>
            <dl className="kv">
              <dt>요청</dt><dd>{requesterText(payouts)}</dd>
              <dt>대상</dt><dd>정산서 {detail.batch.statementCount}건 · {won(detail.batch.totalAmount)}</dd>
              <dt>보류</dt><dd>{detail.holds.length}건</dd>
              <dt>필요 승인</dt><dd>commander 1명 · {approvalText(payouts)}</dd>
            </dl>
            <div className="row wrap" style={{ gap: 6 }}>
              <button className="btn btn-primary btn-sm" type="button" disabled={isDecisionOff} onClick={decision.openReauth} aria-describedby="approve-why">지급 묶음 승인하기</button>
              <button className="btn btn-outline btn-sm" type="button" disabled={isDecisionOff} onClick={decision.openReject}>반려하기</button>
            </div>
            <p className="hint" id="approve-why">{approveHint(approve, selectedApproval)}</p>
            <hr className="divider" />
            <h3 className="t-sm fw-b">지급 건</h3>
            {detail.payouts.length === 0 ? <p className="t-sm muted">아직 지급 건이 없습니다. 승인 뒤 만들어집니다.</p> : (
              <ul className="col">
                {detail.payouts.map((p) => (
                  <li key={p.payoutId} className="row between" style={{ gap: 8, padding: '8px 0', borderBottom: '1px solid var(--border)' }}>
                    <div className="col" style={{ gap: 2, minWidth: 0 }}>
                      <span className="hash">{p.refPayoutId}</span>
                      <span className="t-xs muted">{p.pgPayoutId ?? '결제사 ID 없음'}{p.errorCode ? ` · ${p.errorCode}` : ''}</span>
                    </div>
                    <div className="col" style={{ gap: 4, alignItems: 'flex-end' }}>
                      <span className="t-sm num">{won(p.amount)}</span>
                      <span className="badge">{statusLabel(p.status)}</span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
            {detail.batch.pg === 'PORTONE' ? (
              <div className="row" style={{ gap: 8 }}>
                <input className="input input-sm" aria-label="포트원 일괄 지급 ID" placeholder="일괄 지급 ID" value={portone.bulkPayoutId} onChange={(e) => portone.setBulkPayoutId(e.target.value)} />
                <button className="btn btn-secondary btn-sm" type="button" disabled={!write || busy || isStale || portone.bulkPayoutId.trim() === ''} onClick={portone.openPortone}>실행 기록 저장하기</button>
              </div>
            ) : null}
            <p className="t-xs muted">지급한 돈은 결제사가 되돌려 주지 않습니다. 합계와 제외 목록을 확인하세요.</p>
          </>
        )}
      </div>
    </section>
  );
}
