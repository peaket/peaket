// SCR-049 ④ 고른 지급 묶음의 상세와 승인·반려·포트원 실행 기록 단추. 단추는 확인 창만 열고, 보내는 일은 model의 훅이 한다.
// 휴대폰에서는 보기만 한다. 승인은 승인 업무 화면에서 한다(d5 §3.9).
import { Link } from 'react-router';
import { BigScreenNote } from '@/features/screen-access';
import { StaffName } from '@/features/staff-name';
import { approvalStateText, approveHint, isPastDue, transferCheckSummary } from '../model/batch-state';
import { formatKst, statusLabel, transferCheckLabel, won, type PayoutRow } from '../model/settlement-payout';
import { problemText } from '../model/payout-problem';
import type { BatchDecision } from '../model/use-batch-decision';
import type { PayoutRead } from '../model/use-payout-read';
import type { PortoneExecution } from '../model/use-portone-execution';

type DetailWaitingProps = Pick<PayoutRead, 'detailError' | 'batchId' | 'retryDetail'>;

/** 상세를 아직 그릴 수 없을 때 */
function DetailWaiting({ detailError, batchId, retryDetail }: DetailWaitingProps) {
  if (detailError) {
    return (
      <div className="col" style={{ gap: 8, alignItems: 'flex-start' }}>
        <p className="t-sm" role="alert">묶음 상세를 불러오지 못했습니다. {problemText(detailError)}</p>
        <button className="btn btn-outline btn-sm" type="button" onClick={retryDetail}>다시 시도</button>
      </div>
    );
  }
  return <p className="t-sm muted" role="status">{batchId ? '묶음 상세를 불러오는 중…' : '이 지급일에는 고를 지급 묶음이 없습니다.'}</p>;
}

type RequesterProps = Pick<PayoutRead, 'selectedApproval' | 'approvalsHidden'>;

function Requester({ selectedApproval, approvalsHidden }: RequesterProps) {
  if (!selectedApproval) return approvalsHidden ? '볼 수 없음' : '—';
  const { adminAccountId } = selectedApproval.requestedBy ?? {};
  return <>{adminAccountId ? <><StaffName accountId={adminAccountId} /> · </> : null}{formatKst(selectedApproval.requestedAt)}</>;
}

function payoutBadgeClass(status: string): string {
  if (status === 'COMPLETED') return 'badge badge-success';
  return status === 'FAILED' ? 'badge badge-danger' : 'badge';
}

function PayoutItem({ payout: p }: { payout: PayoutRow }) {
  const check = transferCheckLabel(p.transferCheck);
  return (
    <li className="row between" style={{ gap: 8, padding: '8px 0', borderBottom: '1px solid var(--border)' }}>
      <div className="col" style={{ gap: 2, minWidth: 0 }}>
        <span className="hash">{p.refPayoutId}</span>
        <span className="t-xs muted">{p.pgPayoutId ? `결제사 지급 ID ${p.pgPayoutId}` : '결제사 지급 ID 없음'}</span>
        {p.errorCode ? <span className="t-xs" style={{ color: 'var(--danger)' }} title={p.errorCode}>결제사가 지급하지 못했습니다. CS 처리함의 &apos;지급 실패&apos; 건을 확인하세요.</span> : null}
      </div>
      <div className="col" style={{ gap: 4, alignItems: 'flex-end' }}>
        <span className="t-sm num">{won(p.amount)}</span>
        <span className={payoutBadgeClass(p.status)}>{statusLabel(p.status)}</span>
        {check ? <span className={p.transferCheck === 'MATCHED' ? 'badge' : 'badge badge-warning'}>{check}</span> : null}
      </div>
    </li>
  );
}

export interface BatchDetailPanelProps {
  payouts: PayoutRead;
  approve: boolean;
  write: boolean;
  busy: boolean;
  isPhone: boolean;
  decision: BatchDecision;
  portone: PortoneExecution;
}

export function BatchDetailPanel({ payouts, approve, write, busy, isPhone, decision, portone }: BatchDetailPanelProps) {
  const { detail, selectedApproval, isStale } = payouts;
  const isDecisionOff = !approve || !selectedApproval?.canApprove || busy || isStale;
  const checks = detail ? transferCheckSummary(detail.payouts) : null;
  const isPortone = detail?.batch.pg === 'PORTONE';
  return (
    <section className="widget" aria-labelledby="h-detail">
      <div className="widget-head">
        <h2 className="t-sm fw-b" id="h-detail">묶음 상세</h2>
        {selectedApproval ? <span className="badge">{statusLabel(selectedApproval.status)}</span> : null}
      </div>
      <div className="widget-body col" style={{ gap: 10 }}>
        {!detail ? <DetailWaiting detailError={payouts.detailError} batchId={payouts.batchId} retryDetail={payouts.retryDetail} /> : (
          <>
            <dl className="kv">
              <dt>요청</dt><dd><Requester selectedApproval={selectedApproval} approvalsHidden={payouts.approvalsHidden} /></dd>
              <dt>대상</dt><dd>정산서 {detail.batch.statementCount}건 · {won(detail.batch.totalAmount)}</dd>
              <dt>제외·보류</dt><dd>{detail.holds.length}건</dd>
              <dt>필요 승인</dt><dd>commander 1명 · {approvalStateText(detail.batch, selectedApproval)}</dd>
            </dl>
            {isPhone ? null : (
              <div className="row wrap" style={{ gap: 6 }}>
                <button className="btn btn-primary btn-sm" type="button" disabled={isDecisionOff || isPastDue(selectedApproval)} onClick={decision.openReauth} aria-describedby="approve-why">지급 묶음 승인하기</button>
                <button className="btn btn-outline btn-sm" type="button" disabled={isDecisionOff} onClick={decision.openReject}>반려하기</button>
              </div>
            )}
            <p className="hint" id="approve-why">{approveHint({ batch: detail.batch, approval: selectedApproval, isCommander: approve, isStale })}</p>
            {selectedApproval ? (
              <Link className="link-more" to={`/cs/approvals/${selectedApproval.approvalId}`}>
                승인 업무에서 보기 <i className="ic ic-chevron-right" aria-hidden="true" />
              </Link>
            ) : null}
            <hr className="divider" />
            <h3 className="t-sm fw-b">지급 건</h3>
            {checks ? <p className="t-xs muted">출금 대사: {checks}</p> : null}
            {detail.payouts.length === 0 ? <p className="t-sm muted">아직 지급 건이 없습니다. 승인 뒤 만들어집니다.</p> : (
              <ul className="col">
                {detail.payouts.map((p) => <PayoutItem key={p.payoutId} payout={p} />)}
              </ul>
            )}
            {isPortone && isPhone ? <BigScreenNote what="포트원 실행 기록" /> : null}
            {isPortone && !isPhone ? (
              <form
                className="col"
                style={{ gap: 6 }}
                onSubmit={(e) => {
                  e.preventDefault();
                  portone.openPortone();
                }}
              >
                <label className="label" htmlFor="portone-bulk-id">포트원 일괄 지급 ID</label>
                <div className="row" style={{ gap: 8 }}>
                  <input id="portone-bulk-id" className="input input-sm" aria-label="포트원 일괄 지급 ID" placeholder="일괄 지급 ID" value={portone.bulkPayoutId} disabled={!write} onChange={(e) => portone.setBulkPayoutId(e.target.value)} aria-describedby="portone-why" />
                  <button className="btn btn-secondary btn-sm" type="submit" style={{ flex: 'none' }} disabled={!write || busy || isStale || portone.bulkPayoutId.trim() === ''}>실행 기록 저장하기</button>
                </div>
                <p className="hint" id="portone-why">{write ? '포트원 콘솔에서 일괄 지급을 실행한 뒤 일괄 지급 ID를 적어 주세요. 기록하면 30분마다 포트원 지급 내역을 불러 이 묶음과 대조해 보입니다.' : '실행 기록은 operator가 합니다.'}</p>
              </form>
            ) : null}
            <p className="t-xs muted">지급한 돈은 결제사가 되돌려 주지 않습니다. 합계와 제외 목록을 확인하세요.</p>
          </>
        )}
      </div>
    </section>
  );
}
