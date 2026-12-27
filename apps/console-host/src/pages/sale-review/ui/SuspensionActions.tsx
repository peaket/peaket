// SCR-048 판매 중지·재개 요청 단추(ADR-0123, d5 §7.9 ④). 회차마다 운영 명령(SALE_STOP·SALE_RESUME)을 내고, 요청자가 아닌 commander가 운영 명령 화면에서 승인한다.
import { useState } from 'react';
import type { SaleReviewDetail } from '../model/sale-review';
import type { ReviewDesk } from '../model/use-review-desk';
import type { SentSuspension, SuspensionKind, suspensionPendingOf } from '../model/use-suspension-request';
import { SuspensionDialog } from './SuspensionDialog';

export interface SuspensionActionsProps {
  detail: SaleReviewDetail;
  pending: ReturnType<typeof suspensionPendingOf>;
  onSent(sent: SentSuspension): void;
  /** 새 요청을 열어 이 공연의 앞 요청 알림을 거둔다 */
  onReopen(): void;
  desk: ReviewDesk;
}

export function SuspensionActions({ detail, pending, onSent, onReopen, desk }: SuspensionActionsProps) {
  const { setNotice, write, busy } = desk;
  const isLocked = !write || busy;
  const [suspendFor, setSuspendFor] = useState<SuspensionKind | null>(null);

  const openRequest = (kind: SuspensionKind) => {
    if (isLocked) return;
    setSuspendFor(kind);
    onReopen();
    setNotice(null);
  };

  return (
    <>
      {detail.status === 'APPROVED' ? (
        <div className="row wrap" style={{ gap: 8, alignItems: 'center' }}>
          <button className="btn btn-danger-outline" type="button" disabled={isLocked || pending.stop} onClick={() => openRequest('SALE_STOP')}>
            판매 중지 요청
          </button>
          <span className="hint">
            {pending.stop
              ? '판매 중지 요청이 이미 승인을 기다립니다.'
              : '사유 코드와 사유를 적으면 요청자가 아닌 commander가 승인 업무에서 승인합니다.'}
          </span>
        </div>
      ) : null}

      {detail.status === 'SUSPENDED' ? (
        <div className="row wrap" style={{ gap: 8, alignItems: 'center' }}>
          <button className="btn btn-primary" type="button" disabled={isLocked || pending.resume} onClick={() => openRequest('SALE_RESUME')}>
            판매 재개 요청
          </button>
          <span className="hint">
            {pending.resume
              ? '판매 재개 요청이 이미 승인을 기다립니다.'
              : '요청자가 아닌 commander가 승인 업무에서 승인하면 다시 열립니다.'}
          </span>
        </div>
      ) : null}
      {suspendFor !== null ? <SuspensionDialog detail={detail} kind={suspendFor} desk={desk} onSent={onSent} onClose={() => setSuspendFor(null)} /> : null}
    </>
  );
}
