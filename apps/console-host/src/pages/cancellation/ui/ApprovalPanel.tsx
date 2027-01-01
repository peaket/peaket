// SCR-047 ④ 2인 확정, 판정 뒤 반려, 총괄 책임자의 최종 반려. 할 수 없으면 단추를 끄고 까닭을 적는다.
import { useState } from 'react';
import { countOf, kindLabel, won } from '../model/labels';
import type { DetailView } from '../model/live';
import type { CancellationDesk } from '../model/use-cancellation-desk';
import { ApproveAction } from './ApproveAction';
import { FinalRejectAction } from './FinalRejectAction';
import { RejectDialog } from './RejectDialog';
import { JudgeName } from './RequestFacts';

export interface ApprovalPanelProps {
  detail: DetailView;
  /** 결정에 쓰는 상태. 다시 읽지 못했으면 UNKNOWN이다 */
  status: string;
  canWrite: boolean;
  /** 총괄 책임자인가. 최종 반려는 총괄 책임자만 한다 */
  isCommander: boolean;
  /** 판정한 사람이 보고 있는가 */
  isJudge: boolean;
  desk: CancellationDesk;
}

function blockedReason({ status, canWrite, isJudge }: Pick<ApprovalPanelProps, 'status' | 'canWrite' | 'isJudge'>): string | null {
  if (!canWrite) return '확정과 반려는 운영자·총괄 책임자가 합니다.';
  if (status === 'UNKNOWN') return '지금 상태를 다시 읽지 못했습니다. 새로 고친 뒤 정해 주세요.';
  if (status === 'REJECTED') return '반려된 요청이라 확정할 것이 없습니다.';
  if (status !== 'PENDING_APPROVAL') return '총괄 책임자가 판정하고 미리보기가 만들어진 뒤에 확정할 수 있습니다.';
  if (isJudge) return '판정한 분은 두 번째 승인을 할 수 없습니다. 다른 운영자·총괄 책임자에게 확인을 요청하세요.';
  return null;
}

export function ApprovalPanel({ detail, status, canWrite, isCommander, isJudge, desk }: ApprovalPanelProps) {
  const [isRejecting, setRejecting] = useState(false);
  const blocked = blockedReason({ status, canWrite, isJudge });
  const isPending = status === 'PENDING_APPROVAL';
  const canRejectFinally = isCommander && (isPending || status === 'JUDGED');
  return (
    <section className="widget" aria-labelledby="h-approve">
      <div className="widget-head">
        <h2 className="t-sm fw-b" id="h-approve">
          ④ 2인 확정
        </h2>
        {isPending ? <span className="badge badge-warning">확정 대기</span> : null}
      </div>
      <div className="widget-body" style={{ gap: 10 }}>
        <p className="t-sm">
          판정자: <JudgeName detail={detail} />. 판정한 분은 두 번째 승인을 할 수 없습니다.
        </p>
        {isPending && detail.dryRun ? (
          <p className="t-sm fw-b">
            회차 {kindLabel(detail.kind)} 확정 · 대상 {countOf(detail.dryRun.targetOrders)} · 환급 {won(detail.dryRun.refundTotal)}
            {detail.kind === 'CANCEL' ? ` · 배상 ${won(detail.dryRun.compensationTotal)}` : ''}
            {detail.dryRun.walkup ? ` · 매표소 환급 ${won(detail.dryRun.walkup.refundTotal)}` : ''}
          </p>
        ) : null}
        {blocked ? <p className="hint">{blocked}</p> : <p className="hint">확정하면 실행된 환불은 되돌릴 수 없습니다. 확정 직전에 비밀번호·인증 앱 코드·패스키로 다시 인증합니다.</p>}
        {canWrite && detail.status !== 'REJECTED' ? (
          <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
            {detail.status === 'PENDING_APPROVAL' ? (
              <button className="btn btn-outline" type="button" onClick={() => setRejecting(true)} disabled={blocked !== null || desk.busy !== null}>
                반려
              </button>
            ) : null}
            <ApproveAction detail={detail} label="확정" isDisabled={blocked !== null} desk={desk} />
          </div>
        ) : null}
        {canRejectFinally ? <FinalRejectAction detail={detail} desk={desk} /> : null}
      </div>
      {isRejecting ? <RejectDialog requestId={detail.requestId} isJudged desk={desk} onClose={() => setRejecting(false)} /> : null}
    </section>
  );
}
