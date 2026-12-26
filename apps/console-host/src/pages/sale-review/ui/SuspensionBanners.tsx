// SCR-048 판매 중지·재개의 지금 상태 알림(ADR-0123, d5 §7.9 ④): 보낸 요청, 승인 대기, 판매 중지됨.
import { Link } from 'react-router';
import type { SentSuspension, suspensionPendingOf } from '../model/use-suspension-request';

export interface SuspensionBannersProps {
  suspendResult: SentSuspension | null;
  pending: ReturnType<typeof suspensionPendingOf>;
  isSuspended: boolean;
}

export function SuspensionBanners({ suspendResult, pending, isSuspended }: SuspensionBannersProps) {
  return (
    <>
      {suspendResult ? (
        <div className="banner banner-info" role="status" style={{ marginBottom: 12 }}>
          <div className="banner-body">
            {suspendResult.kind === 'SALE_STOP' ? '판매 중지' : '판매 재개'} 요청 {suspendResult.total}건을 보냈습니다. 승인 전까지 공개와 판매 상태는 그대로입니다.{' '}
            <Link to={`/commands?state=PENDING_APPROVAL&type=${suspendResult.kind}`} className="link-more">
              운영 명령 승인 열기
              <i className="ic ic-chevron-right" aria-hidden="true" />
            </Link>{' '}
            <span className="t-xs muted">참조 {suspendResult.suspensionRef}</span>
          </div>
        </div>
      ) : null}

      {pending.stop ? (
        <div className="banner banner-warning" role="status" style={{ marginBottom: 12 }}>
          <div className="banner-body">
            판매 중지 승인을 기다립니다. 승인 전까지 공개와 판매는 계속됩니다. 급하면 명령 3으로 판매만 먼저 멈추세요.{' '}
            <Link to="/commands?state=PENDING_APPROVAL&type=SALE_STOP" className="link-more">
              운영 명령 승인 열기
              <i className="ic ic-chevron-right" aria-hidden="true" />
            </Link>
          </div>
        </div>
      ) : null}

      {pending.resume ? (
        <div className="banner banner-warning" role="status" style={{ marginBottom: 12 }}>
          <div className="banner-body">
            판매 재개 승인을 기다립니다. 승인 전까지 공개와 검색은 빠진 채이고 새 판매도 막혀 있습니다.{' '}
            <Link to="/commands?state=PENDING_APPROVAL&type=SALE_RESUME" className="link-more">
              운영 명령 승인 열기
              <i className="ic ic-chevron-right" aria-hidden="true" />
            </Link>
          </div>
        </div>
      ) : null}

      {isSuspended ? (
        <div className="banner banner-danger" role="alert" style={{ marginBottom: 12 }}>
          <div className="banner-body">
            <span className="banner-title">판매 중지</span>
            공개와 검색에서 빠졌고 새 판매가 막혔습니다. 이미 판매한 티켓은 유효하고, 정산 지급은 보류됩니다.
          </div>
        </div>
      ) : null}
    </>
  );
}
