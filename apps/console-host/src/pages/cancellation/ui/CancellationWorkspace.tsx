// SCR-047 고른 요청 하나의 작업대. 쓰던 사유와 재인증 창이 모두 이 요청의 것이라, 부르는 쪽이 key={requestId}로 요청마다 새로 연다.
import type { ConsoleRole } from '@peaket/ds/ConsoleShell';
import { useOpsSession } from '@/shared/api/session-query';
import { useLayout } from '@/shared/lib/layout';
import { isConfirmed, type DetailView } from '../model/live';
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
  const isPhone = useLayout() === 'phone';
  const { result } = useOpsSession();
  const isJudge = result?.kind === 'session' && detail.judgedById !== null && result.session.adminAccountId === detail.judgedById;
  const hasProgress = isConfirmed(detail.status);
  return (
    <>
      <RequestFacts detail={detail} />
      {hasProgress ? <ProgressPanel detail={detail} role={role} canWrite={canWrite} isJudge={isJudge} isPhone={isPhone} desk={desk} /> : null}
      <div className="cs-cancel-layout">
        <JudgementPanel key={desk.refreshCount} detail={detail} status={status} role={role} isPhone={isPhone} desk={desk} />
        <PreviewPanel preview={detail.dryRun} isPostponed={detail.kind === 'POSTPONE'} />
      </div>
      {hasProgress ? null : <ApprovalPanel detail={detail} status={status} canWrite={canWrite} isCommander={role === 'commander'} isJudge={isJudge} desk={desk} />}
    </>
  );
}
