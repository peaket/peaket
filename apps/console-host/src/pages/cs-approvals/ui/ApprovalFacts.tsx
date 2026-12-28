// SCR-046 승인 업무 하나의 사실: 종류·상태·대상·금액·사유·증빙·요청·승인·기한·끝난 까닭. 종류마다의 카드가 이 위에 제 줄을 더한다.
// 서버 글은 글자 노드로만 그리고, 결제사·계좌·요청자 개인정보는 그리지 않는다.
import type { ReactNode } from 'react';
import { requestReasonLabel } from '@/entities/approval/reason';
import { useStaffName } from '@/features/staff-name';
import { kstDateTime } from '@/shared/lib/kst';
import { closeReasonOf, evidenceOf, isClosed, kindLabel, quorumLabel, shortRef, statusBadge, statusOf, type ApprovalKind, type ApprovalView } from '../model/live';
import { Requester } from './Requester';

export const won = (v: number | null): string => (v === null ? '—' : `${v.toLocaleString('ko-KR')}원`);

const TARGET_LABELS: Partial<Record<ApprovalKind, string>> = {
  SYSTEM_FAULT_REFUND: '주문',
  DISCRETIONARY_WAIVER: '주문',
  MINOR_CONTRACT_CANCEL: '주문',
  TRANSFER_RECLAIM: '표',
  PAYOUT_BATCH: '지급 묶음',
  SETTLEMENT_ADJUSTMENT: '정산서',
  CONTRACT_TERMS_CHANGE: '파트너사',
};

export interface ApprovalFactsProps {
  view: ApprovalView;
  /** 이 승인이 무엇을 하는지 한 줄 */
  note?: string;
  /** 대상 자리에 보일 것. 없으면 내부 ID의 끝자리 */
  target?: ReactNode;
  amountLabel?: string;
  /** 사유의 이름. 없으면 사유 코드의 이름을 찾는다 */
  reason?: string;
  /** 종류마다의 줄(dt·dd) */
  children?: ReactNode;
}

export function ApprovalFacts({ view, note, target, amountLabel = '금액', reason, children }: ApprovalFactsProps) {
  const nameOf = useStaffName();
  const quorum = quorumLabel(view.requiredApprovals);
  const evidence = evidenceOf(view);
  const reasonName = reason ?? requestReasonLabel(view.kind, view.reasonCode);
  const closed = closeReasonOf(view);
  const hasAmount = view.amount !== null && view.kind !== 'TRANSFER_RECLAIM' && view.kind !== 'COMMANDER_ROLE_CHANGE' && view.kind !== 'CONTRACT_TERMS_CHANGE';
  return (
    <div className="col" style={{ gap: 12 }}>
      <header className="row wrap" style={{ gap: 8 }}>
        <h3 className="t-lg fw-b">{kindLabel(view.kind)}</h3>
        <span className={statusBadge(view.status)}>{statusOf(view.status)}</span>
        {quorum ? <span className="badge badge-outline">{quorum}</span> : null}
      </header>
      {note ? <p className="t-sm muted">{note}</p> : null}
      {closed ? (
        <p className={view.status === 'FAILED' ? 'banner banner-danger' : 'banner banner-info'}>
          <span className="banner-body">
            <span className="banner-title">{closed.label}</span>
            {closed.text}
          </span>
        </p>
      ) : null}
      <dl className="kv cs-approval-facts">
        <dt>{TARGET_LABELS[view.kind] ?? '대상'}</dt>
        <dd>{target ?? shortRef(view.targetRef)}</dd>
        {hasAmount ? (
          <>
            <dt>{amountLabel}</dt>
            <dd className="fw-b">{won(view.amount)}</dd>
          </>
        ) : null}
        {children}
        {reasonName ? (
          <>
            <dt>사유</dt>
            <dd>{reasonName}</dd>
          </>
        ) : null}
        {view.reasonText ? (
          <>
            <dt>요청 근거</dt>
            <dd>{view.reasonText}</dd>
          </>
        ) : null}
        {evidence ? (
          <>
            <dt>확인한 증빙</dt>
            <dd>{evidence}</dd>
          </>
        ) : null}
        <dt>요청</dt>
        <dd>
          <Requester view={view} /> · {kstDateTime(view.requestedAt)}
        </dd>
        {view.approvals.length > 0 ? (
          <>
            <dt>승인한 분</dt>
            <dd>{view.approvals.map(nameOf).join(', ')}</dd>
          </>
        ) : null}
        {view.dueAt && !isClosed(view.status) ? (
          <>
            <dt>승인 기한</dt>
            <dd>{kstDateTime(view.dueAt)}</dd>
          </>
        ) : null}
      </dl>
    </div>
  );
}
