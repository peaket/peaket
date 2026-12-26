// SCR-047 고른 요청 하나의 작업대. 쓰던 사유와 재인증 창이 모두 이 요청의 것이라, 부르는 쪽이 key={requestId}로 요청마다 새로 연다.
import type { ConsoleRole } from '@peaket/ds/ConsoleShell';
import type { DetailView } from '../model/live';
import type { CancellationDesk } from '../model/use-cancellation-desk';
import { ApprovalPanel } from './ApprovalPanel';
import { JudgementPanel } from './JudgementPanel';
import { PreviewPanel } from './PreviewPanel';
import { ProgressPanel } from './ProgressPanel';
import { RequestFacts } from './RequestFacts';

export interface CancellationWorkspaceProps {
  detail: DetailView;
  /** 결정에 쓰는 상태. 다시 읽지 못했으면 UNKNOWN이라 아무것도 정하지 못한다 */
  status: string;
  role: ConsoleRole;
  canWrite: boolean;
  desk: CancellationDesk;
}

export function CancellationWorkspace({ detail, status, role, canWrite, desk }: CancellationWorkspaceProps) {
  const canJudge = role === 'commander';
  const canApprove = canWrite && status === 'PENDING_APPROVAL';
  const canJudgeNow = canJudge && (status === 'REQUESTED' || status === 'JUDGED' || status === 'PENDING_APPROVAL');
  // 판정 전(REQUESTED) 반려는 commander만이다(서버 403 rejection-not-allowed와 같은 가드, RV-07)
  const canReject = (status === 'REQUESTED' ? canJudge : canWrite) && (status === 'REQUESTED' || status === 'JUDGED' || status === 'PENDING_APPROVAL');
  return (
    <>
      <RequestFacts detail={detail} />
      <div className="grid-12 cs-cancel-layout" data-cs-two-col style={{ rowGap: 16, alignItems: 'start' }}>
        <JudgementPanel key={desk.refreshCount} detail={detail} canJudgeNow={canJudgeNow} canReject={canReject} desk={desk} />
        <PreviewPanel preview={detail.dryRun} />
      </div>
      <ApprovalPanel detail={detail} isPendingApproval={status === 'PENDING_APPROVAL'} canApprove={canApprove} desk={desk} />
      <ProgressPanel detail={detail} role={role} desk={desk} />
    </>
  );
}
