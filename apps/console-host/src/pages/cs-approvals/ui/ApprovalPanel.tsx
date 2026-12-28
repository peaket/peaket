// SCR-046 오른쪽 판단 판: 승인 업무 하나를 읽어 종류에 맞는 판에 넘긴다.
// 부정 예매 조치는 상세를 읽을 때마다 요약 열람이 접속기록에 남는다. 읽는 곳을 여기 하나로 두어 한 번 열면 한 번만 남긴다(forensic-replay §6.7.5).
import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { approvalQuery } from '@/shared/api/approvals-query';
import { failureOf } from '@/shared/api/ops-read';
import { approvalViewOf, type Actor, type ApprovalView } from '../model/live';
import { ApprovalDetail } from './ApprovalDetail';
import { FraudApproval } from './FraudApproval';

export interface ApprovalPanelProps {
  approvalId: string;
  actor: Actor | null;
  /** 지금 거르기를 지킨 목록의 주소 */
  listHref: string;
}

export function ApprovalPanel({ approvalId, actor, listHref }: ApprovalPanelProps) {
  const read = useQuery(approvalQuery(approvalId));
  const view = useMemo<ApprovalView | null>(() => (read.data ? approvalViewOf(read.data) : null), [read.data]);
  const retry = () => void read.refetch();

  return (
    <section className="widget" aria-labelledby="approval-detail-h">
      <div className="widget-head">
        <h2 className="t-sm fw-b" id="approval-detail-h">
          승인 업무 상세
        </h2>
      </div>
      <div className="widget-body col" style={{ gap: 16 }}>
        {read.isPending ? (
          <p className="t-sm muted" role="status">
            승인 업무를 불러오는 중…
          </p>
        ) : null}
        {read.isLoadingError ? <LoadFailure status={failureOf(read.error).status} listHref={listHref} onRetry={retry} /> : null}
        {read.isRefetchError && view?.kind !== 'FRAUD_ACTION' ? (
          <div className="banner banner-warning" role="alert">
            <span className="banner-body">지금 상태를 다시 읽지 못했습니다. 아래는 앞서 받은 내용입니다.</span>
            <button className="btn btn-outline btn-sm" type="button" onClick={retry}>
              다시 불러오기
            </button>
          </div>
        ) : null}
        {read.data && !view ? (
          <p className="t-sm" role="alert">
            이 승인 업무의 내용을 읽지 못했습니다. 콘솔을 새로 고친 뒤 다시 열어 주세요.
          </p>
        ) : null}
        {view?.kind === 'FRAUD_ACTION' ? <FraudApproval detail={read.data as unknown as Record<string, unknown>} approvalId={approvalId} isStale={read.isRefetchError} actor={actor} /> : null}
        {view && view.kind !== 'FRAUD_ACTION' ? <ApprovalDetail view={view} actor={actor} /> : null}
      </div>
    </section>
  );
}

/** 없는 업무와 볼 수 없는 업무는 서버가 같은 404로 답한다(openapi getOpsApprovalRequest) */
function LoadFailure({ status, listHref, onRetry }: { status: number; listHref: string; onRetry(): void }) {
  const isClosed = status === 404 || status === 403;
  return (
    <div className="state" role="alert">
      <h3 className="t-lg fw-b">{isClosed ? '이 승인 요청은 열 수 없습니다' : '승인 업무를 불러오지 못했습니다'}</h3>
      <p className="t-sm muted">
        {isClosed
          ? '없는 요청이거나 지금 계정으로 열 수 없는 요청입니다. 요청한 분과 그 업무를 승인할 수 있는 분만 엽니다. 링크를 잘못 받았다면 보낸 분에게 알려 주세요.'
          : '잠시 뒤 다시 시도해 주세요.'}
      </p>
      <div className="row wrap" style={{ gap: 8, justifyContent: 'center' }}>
        {isClosed ? null : (
          <button className="btn btn-primary" type="button" onClick={onRetry}>
            다시 시도
          </button>
        )}
        <Link className="btn btn-outline" to={listHref}>
          요청 목록으로
        </Link>
      </div>
    </div>
  );
}
