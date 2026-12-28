// SCR-048 판매 중지·재개와 회차 취소 요청 단추(ADR-0123, d5 §7.9 ④).
// 판매 중지·재개는 회차마다 운영 명령(SALE_STOP·SALE_RESUME)을 내고, 요청자가 아닌 commander가 운영 명령 화면에서 승인한다.
import { useState } from 'react';
import { useChosenRole } from '@/features/preview-host';
import type { SaleReviewDetail } from '../model/sale-review';
import type { ReviewDesk } from '../model/use-review-desk';
import type { SentSuspension, SuspensionKind, suspensionPendingOf } from '../model/use-suspension-request';
import { CancelEventDialog } from './CancelEventDialog';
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
  // 역할을 모르면 막지 않고 서버에 맡긴다
  const canCancelEvent = (useChosenRole() ?? 'commander') === 'commander';
  const [suspendFor, setSuspendFor] = useState<SuspensionKind | null>(null);
  const [isCancelOpen, setCancelOpen] = useState(false);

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
            {pending.stop ? '판매 중지 요청이 이미 승인을 기다립니다.' : '요청자가 아닌 commander가 운영 명령 화면에서 승인하면 공개와 새 판매가 멈춥니다.'}
          </span>
        </div>
      ) : null}

      {detail.status === 'SUSPENDED' ? (
        <div className="col" style={{ gap: 6 }}>
          <div className="row wrap" style={{ gap: 8 }}>
            <button className="btn btn-primary" type="button" disabled={isLocked || pending.resume} onClick={() => openRequest('SALE_RESUME')}>
              판매 재개 요청
            </button>
            <button
              className="btn btn-danger-outline"
              type="button"
              disabled={isLocked || !canCancelEvent}
              onClick={() => {
                setNotice(null);
                setCancelOpen(true);
              }}
            >
              회차 취소 요청
            </button>
          </div>
          <span className="hint">
            {pending.resume ? '판매 재개 요청이 이미 승인을 기다립니다.' : '판매 재개는 요청자가 아닌 commander가 운영 명령 화면에서 승인하면 다시 열립니다.'}
          </span>
          {canCancelEvent ? null : <span className="hint">회차 취소 요청은 commander가 합니다. 회차를 골라 회차 취소 판정으로 넘깁니다.</span>}
        </div>
      ) : null}
      {suspendFor !== null ? <SuspensionDialog detail={detail} kind={suspendFor} desk={desk} onSent={onSent} onClose={() => setSuspendFor(null)} /> : null}
      {isCancelOpen ? <CancelEventDialog detail={detail} desk={desk} onClose={() => setCancelOpen(false)} /> : null}
    </>
  );
}
