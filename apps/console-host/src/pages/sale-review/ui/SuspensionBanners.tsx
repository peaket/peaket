// SCR-048 판매 중지·재개의 지금 상태 알림(ADR-0123, d5 §7.9 ④): 보낸 요청, 승인 대기, 판매 중지됨.
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { opsApiAvailable } from '@/shared/api';
import { kstDateTime } from '@/shared/lib/kst';
import { heldStatementsQuery, heldStatementsText } from '../model/held-statements';
import { suspensionText } from '../model/labels';
import type { SaleReviewDetail } from '../model/sale-review';
import type { SentSuspension, suspensionPendingOf } from '../model/use-suspension-request';

export interface SuspensionBannersProps {
  suspendResult: SentSuspension | null;
  pending: ReturnType<typeof suspensionPendingOf>;
  detail: SaleReviewDetail;
}

/** 이 공연의 판매 중지로 지급을 멈춘 정산서 수. 정산서를 읽지 못하면 아무것도 적지 않는다 */
function HeldStatements({ detail }: { detail: SaleReviewDetail }) {
  const { data } = useQuery({ ...heldStatementsQuery, enabled: opsApiAvailable() });
  const text = heldStatementsText(data, detail.events.map((e) => e.eventId));
  return text ? <strong>{text}</strong> : null;
}

export function SuspensionBanners({ suspendResult, pending, detail }: SuspensionBannersProps) {
  return (
    <>
      {suspendResult ? (
        <div className="banner banner-info" role="status">
          <div className="banner-body">
            {suspendResult.kind === 'SALE_STOP' ? '판매 중지' : '판매 재개'} 요청 {suspendResult.total}건을 보냈습니다. 회차마다 한 건이고, 승인 전까지 공개와 판매 상태는 그대로입니다.{' '}
            <Link to={`/commands?state=PENDING_APPROVAL&type=${suspendResult.kind}`} className="link-more">
              운영 명령 승인 열기
              <i className="ic ic-chevron-right" aria-hidden="true" />
            </Link>
          </div>
        </div>
      ) : null}

      {pending.stop ? (
        <div className="banner banner-warning" role="status">
          <div className="banner-body">
            판매 중지 승인을 기다립니다. 승인 전까지 공개와 판매는 계속됩니다. 급하면 운영 명령의 [판매 일시정지]로 판매만 먼저 멈추세요.{' '}
            <Link to="/commands?state=PENDING_APPROVAL&type=SALE_STOP" className="link-more">
              운영 명령 승인 열기
              <i className="ic ic-chevron-right" aria-hidden="true" />
            </Link>
          </div>
        </div>
      ) : null}

      {pending.resume ? (
        <div className="banner banner-warning" role="status">
          <div className="banner-body">
            판매 재개 승인을 기다립니다. 승인 전까지 공개와 검색은 빠진 채이고 새 판매도 막혀 있습니다.{' '}
            <Link to="/commands?state=PENDING_APPROVAL&type=SALE_RESUME" className="link-more">
              운영 명령 승인 열기
              <i className="ic ic-chevron-right" aria-hidden="true" />
            </Link>
          </div>
        </div>
      ) : null}

      {detail.status === 'SUSPENDED' ? (
        <div className="banner banner-danger" role="alert">
          <div className="banner-body">
            <span className="banner-title">판매 중지{detail.suspension ? `: ${suspensionText(detail.suspension)}` : ''}</span>
            {detail.suspension ? `${kstDateTime(detail.suspension.suspendedAt)}부터 ` : ''}공개와 검색에서 빠졌고 새 판매가 막혔습니다. 이미 판매한 티켓은 유효하고, 정산 지급은 보류됩니다. <HeldStatements detail={detail} />
          </div>
        </div>
      ) : null}
    </>
  );
}
