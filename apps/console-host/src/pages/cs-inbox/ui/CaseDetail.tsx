// SCR-045 건 하나의 상세와 처리. 추가 검증 이의는 이의 심사, 남용 표시·남용 소명은 전용 패널이 일반 배정·진행·해결을 대신한다.
import type { ReactNode } from 'react';
import { abuseAppealPanelOf, abuseFlagPanelOf } from '../model/abuse-flag';
import { appealPanelOf, canActOn, canActOnCategory, systemRefundPanelOf, type CaseView, type VerificationAppealView } from '../model/live';
import type { AppealOutcome } from '../model/use-appeal-decision';
import type { CaseDesk } from '../model/use-case-desk';
import type { CaseRead } from '../model/use-case-read';
import type { OverrideReviewResult } from '../model/entry-review';
import type { CasePatch, ResolveChoice } from '../model/use-case-update';
import type { ResultNote } from '../model/use-result-note';
import { AbuseFlagPanel } from './AbuseFlagPanel';
import { AppealReview } from './AppealReview';
import { AssignmentControls } from './AssignmentControls';
import { CaseFacts } from './CaseFacts';
import { ReloadBanner } from './ReloadBanner';
import { ResolveForm } from './ResolveForm';
import { SystemRefundPanel } from './SystemRefundPanel';

export interface CaseDetailProps {
  c: CaseView;
  appeal: VerificationAppealView | null;
  read: CaseRead;
  role: string;
  myId: string;
  busy: boolean;
  desk: CaseDesk;
  resultNote: ResultNote;
  onReload(): void;
  onPatch(body: CasePatch, done: string): void;
  onResolve(choice: ResolveChoice): void;
  onOpenDecision(outcome: AppealOutcome): void;
  /** 해결하기 전에 이 건의 판단이 먼저다. 해결 양식을 그리지 않는다 */
  isDecisionPending?: boolean;
  /** 예외 통과의 사후 검토 건에서 고를 수 있는 결과. 그 밖의 건이면 null */
  overrideResults?: readonly OverrideReviewResult[] | null;
  /** 판단에 쓰는 자료. 결과 메모보다 먼저 보인다 */
  children?: ReactNode;
}

/** 이 건을 처리할 수 없는 역할에게, 누가 처리하는지 */
function otherHandlerText(c: CaseView, role: string): string {
  if (role === 'operator' && c.kind === 'APPROVAL_EXECUTION_FAILED' && canActOnCategory('commander', c.kind, c.category)) return '이 건은 그 승인 업무를 다시 실행하는 commander가 처리합니다.';
  if (role === 'operator' || role === 'commander') return '이 건은 CS 담당자가 처리합니다. operator·commander는 지급·대사·KYC 건과 운영 쪽 승인 업무 실행 실패 건만 처리합니다.';
  return '이 건을 처리할 수 있는 역할이 아닙니다.';
}

export function CaseDetail({ c, appeal, read, role, myId, busy, desk, resultNote, onReload, onPatch, onResolve, onOpenDecision, isDecisionPending = false, overrideResults = null, children }: CaseDetailProps) {
  const appealPanel = c.kind === 'VERIFICATION_APPEAL' && appeal ? appealPanelOf(appeal, role, c.status) : null;
  const abusePanel = abuseFlagPanelOf(c, role, read.approvalId) ?? abuseAppealPanelOf(c, role, read.approvalId);
  const refund = systemRefundPanelOf(c.kind, role, c.status);
  const act = canActOn(role, c.kind) && c.status !== 'RESOLVED' && canActOnCategory(role, c.kind, c.category);
  const mine = c.assignee !== null && c.assignee.toLowerCase() === myId;
  const { notice } = desk;
  return (
    <>
      {desk.stale ? <ReloadBanner text="다른 곳에서 이 건을 먼저 고쳤습니다. 다시 불러온 뒤 고쳐 주세요." onReload={onReload} /> : null}
      {read.isShowingOld ? <ReloadBanner text="지금 상태를 다시 읽지 못해 앞서 받은 내용을 보이고 있습니다." onReload={onReload} /> : null}
      {notice ? (
        <div className={`banner ${notice.tone === 'ok' ? 'banner-info' : 'banner-warning'}`} role={notice.tone === 'ok' ? 'status' : 'alert'}>
          <div className="banner-body">{notice.text}</div>
        </div>
      ) : null}
      <CaseFacts c={c} role={role} mine={mine} abuseCategory={abusePanel?.category} />

      {abusePanel ? <AbuseFlagPanel panel={abusePanel} /> : null}
      {read.approvalLookupFailed ? <ReloadBanner text="이어진 승인 업무가 있는지 확인하지 못했습니다." onReload={onReload} /> : null}

      {children}

      {appealPanel ? <AppealReview panel={appealPanel} /> : null}
      {refund ? <SystemRefundPanel caseId={c.caseId} refund={refund} desk={desk} /> : null}

      {!act && !abusePanel && c.status !== 'RESOLVED' ? (
        <p className="t-sm muted" role="note">
          {otherHandlerText(c, role)}
        </p>
      ) : null}
      {act && !abusePanel ? (
        <>
          <AssignmentControls c={c} role={role} myId={myId} mine={mine} busy={busy} onPatch={onPatch} />
          {isDecisionPending ? null : <ResolveForm c={c} resultNote={resultNote} busy={busy} canDecide={appealPanel?.canDecide ?? false} overrideResults={overrideResults} onResolve={onResolve} onOpenDecision={onOpenDecision} />}
        </>
      ) : null}
    </>
  );
}
