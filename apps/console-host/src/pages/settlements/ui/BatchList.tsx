// SCR-049 ② 지급일의 결제사·결제 상점별 지급 묶음 카드. 누르면 그 묶음의 상세를 연다.
import { countText } from '@/shared/lib/count';
import { formatDateKst, formatKst, PG_STORE_LABEL, remainingText, statusLabel, won } from '../model/settlement-payout';
import { approvalOf, type PayoutRead } from '../model/use-payout-read';

function batchBadgeClass(status: string): string {
  if (status === 'COMPLETED') return 'badge badge-success';
  if (status === 'FAILED' || status === 'PARTIAL_FAILED') return 'badge badge-danger';
  return 'badge badge-warning';
}

export interface BatchListProps {
  payouts: PayoutRead;
  payoutDate: string;
  /** 화면의 읽기가 모두 끝났는가. 끝나기 전에는 0건이라 적지 않는다 */
  isReady: boolean;
  onSelect(batchId: string): void;
}

export function BatchList({ payouts, payoutDate, isReady, onSelect }: BatchListProps) {
  const { batches, approvals, batchId } = payouts;
  return (
    <section className="widget" aria-labelledby="h-batches">
      <div className="widget-head">
        <h2 className="t-sm fw-b" id="h-batches">결제사·결제 상점별 지급 묶음 · {formatDateKst(payoutDate)}</h2>
        <span className="badge">{countText(isReady, batches.length)}</span>
      </div>
      <div className="widget-body col" style={{ gap: 10 }}>
        {batches.length === 0 && isReady ? (
          <div className="state" role="status" style={{ padding: 32 }}>
            <h3 className="t-md">오늘 처리할 지급 묶음이 없습니다</h3>
            <p className="t-sm muted">지급일 탭에서 다른 날을 고르면 그날의 지급 묶음과 정산서를 봅니다.</p>
          </div>
        ) : null}
        {batches.map((b) => {
          const approval = approvalOf(approvals, b);
          return (
            <article
              key={b.batchId}
              className={`card${batchId === b.batchId ? ' is-selected' : ''}`}
              style={{ padding: '12px 14px', cursor: 'pointer' }}
              role="button"
              tabIndex={0}
              onClick={() => onSelect(b.batchId)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onSelect(b.batchId);
                }
              }}
              aria-current={batchId === b.batchId ? 'true' : undefined}
            >
              <div className="row between wrap" style={{ gap: 8 }}>
                <div className="col" style={{ gap: 2 }}>
                  <h3 className="t-md fw-b">{b.pg === 'TOSS' ? '토스페이먼츠' : '포트원'} {PG_STORE_LABEL[b.pgStore]} 상점</h3>
                  <span className="t-xs muted">지급일 {formatDateKst(b.payoutDate)} · 승인 기한 {formatKst(b.approvalDueAt)}</span>
                </div>
                <div className="row" style={{ gap: 6 }}>
                  <span className={batchBadgeClass(b.status)}>{statusLabel(b.status)}</span>
                  <span className="badge badge-outline">{remainingText(approval?.dueAt ?? b.approvalDueAt)}</span>
                </div>
              </div>
              <dl className="kv" style={{ marginTop: 8 }}>
                <dt>정산서</dt><dd className="num">{b.statementCount}건</dd>
                <dt>합계</dt><dd className="num">{won(b.totalAmount)}</dd>
                <dt>승인</dt><dd>{approval ? `${statusLabel(approval.status)} · 요청 ${formatKst(approval.requestedAt)}` : '승인 업무 없음'}</dd>
                {b.portoneBulkPayoutId ? <><dt>포트원 일괄 지급</dt><dd>{b.portoneBulkPayoutId}</dd></> : null}
              </dl>
            </article>
          );
        })}
      </div>
    </section>
  );
}
