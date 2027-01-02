// SCR-045 건 하나의 상세와 처리. 판단이 따로 있는 건(추가 검증 이의, 남용 표시·소명, 취소 뒤 입장, 정산 이의, 지급·대사·KYC)은 전용 패널이 일반 해결을 대신한다.
import { useState, type ReactNode } from 'react';
import { OrderPayer } from '@/features/fan-desk';
import { BigScreenNote } from '@/features/screen-access';
import { abuseAppealPanelOf, abuseFlagPanelOf } from '../model/abuse-flag';
import { orderIdOf } from '../model/case-text';
import { isEntryAfterCancelCase } from '../model/cancellation-decision';
import { SETTLEMENT_OPS_KINDS, appealPanelOf, canActOn, canActOnCategory, systemRefundPanelOf, type CaseView, type VerificationAppealView } from '../model/live';
import type { AppealOutcome } from '../model/use-appeal-decision';
import type { CaseDesk } from '../model/use-case-desk';
import type { CaseRead } from '../model/use-case-read';
import type { OverrideReviewResult } from '../model/entry-review';
import type { StatementDisputeView } from '../model/statement-dispute';
import type { CasePatch, ResolveChoice } from '../model/use-case-update';
import type { ResultNote } from '../model/use-result-note';
import { AbuseFlagPanel } from './AbuseFlagPanel';
import { AppealReview } from './AppealReview';
import { AssignmentControls } from './AssignmentControls';
import { CancellationDecisionPanel } from './CancellationDecisionPanel';
import { CaseFacts } from './CaseFacts';
import { DeskNoticeBanner } from './DeskNoticeBanner';
import { PaperCompensationPanel } from './PaperCompensationPanel';
import { ReloadBanner } from './ReloadBanner';
import { ResolveForm } from './ResolveForm';
import { SettlementOpsForm } from './SettlementOpsForm';
import { StatementDisputePanel } from './StatementDisputePanel';
import { SystemRefundPanel } from './SystemRefundPanel';

export interface CaseDetailProps {
  c: CaseView;
  appeal: VerificationAppealView | null;
  statementDispute: StatementDisputeView | null;
  read: CaseRead;
  role: string;
  myId: string;
  /** 휴대폰은 보기만 한다(d5 §3.9) */
  isPhone: boolean;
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
  if (role === 'operator' && c.kind === 'APPROVAL_EXECUTION_FAILED' && canActOnCategory('commander', c.kind, c.category)) return '이 건은 그 승인 업무를 다시 실행하는 총괄 책임자가 처리합니다.';
  if (role === 'cs_agent' && canActOn('cs_lead', c.kind)) return '이 건은 CS 책임자가 처리합니다.';
  if (role === 'operator' || role === 'commander') return '이 건은 CS 담당자가 처리합니다. 운영자·총괄 책임자는 지급·대사·KYC 건과 운영 쪽 승인 업무 실행 실패 건만 처리합니다.';
  return '이 건을 처리할 수 있는 역할이 아닙니다.';
}

export function CaseDetail({ c, appeal, statementDispute, read, role, myId, isPhone, busy, desk, resultNote, onReload, onPatch, onResolve, onOpenDecision, isDecisionPending = false, overrideResults = null, children }: CaseDetailProps) {
  /** 취소 뒤 입장의 판정으로는 끝낼 수 없다고 서버가 답했다. 그때만 일반 해결을 연다 */
  const [isUndecidable, setUndecidable] = useState(false);
  const appealPanel = c.kind === 'VERIFICATION_APPEAL' && appeal ? appealPanelOf(appeal, role, c.status) : null;
  const abusePanel = abuseFlagPanelOf(c, role, read.approvalId) ?? abuseAppealPanelOf(c, role, read.approvalId);
  const refund = systemRefundPanelOf(c.kind, role, c.status);
  const canHandle = canActOn(role, c.kind) && c.status !== 'RESOLVED' && canActOnCategory(role, c.kind, c.category);
  const act = canHandle && !isPhone;
  const mine = c.assignee !== null && c.assignee.toLowerCase() === myId;
  /** 팬의 개인정보라 CS 역할에게, 큰 화면에서만 둔다(d5 §3.9) */
  const payerOrderId = !isPhone && (role === 'cs_agent' || role === 'cs_lead') ? orderIdOf(c) : null;
  const isDisputeCase = c.kind === 'STATEMENT_DISPUTE';
  const isEntryAfterCancel = isEntryAfterCancelCase(c);
  const isOpsMemoCase = SETTLEMENT_OPS_KINDS.has(c.kind);
  const isPanelFirst = (isDisputeCase && statementDispute?.isOpen !== false) || (isEntryAfterCancel && !isUndecidable) || isOpsMemoCase;
  return (
    <>
      {desk.stale ? <ReloadBanner text="다른 곳에서 이 건을 먼저 고쳤습니다. 다시 불러온 뒤 고쳐 주세요." onReload={onReload} /> : null}
      {read.isShowingOld ? <ReloadBanner text="지금 상태를 다시 읽지 못해 앞서 받은 내용을 보이고 있습니다." onReload={onReload} /> : null}
      {desk.notice ? <DeskNoticeBanner notice={desk.notice} /> : null}
      <CaseFacts c={c} role={role} />
      {payerOrderId ? <OrderPayer key={payerOrderId} orderId={payerOrderId} role={role} /> : null}

      {abusePanel ? <AbuseFlagPanel panel={abusePanel} /> : null}
      {read.approvalLookupFailed ? <ReloadBanner text="이어진 승인 업무가 있는지 확인하지 못했습니다." onReload={onReload} /> : null}

      {children}

      {isDisputeCase ? <StatementDisputePanel dispute={statementDispute} role={role} isEditable={act} desk={desk} onReload={onReload} /> : null}
      {isEntryAfterCancel && canHandle ? (
        <CancellationDecisionPanel
          caseId={c.caseId}
          canDecide={act && role === 'cs_lead'}
          blockedText={role === 'cs_lead' ? null : '이 판정은 CS 책임자가 합니다.'}
          desk={desk}
          onUndecidable={() => setUndecidable(true)}
        />
      ) : null}
      {appealPanel ? <AppealReview panel={appealPanel} /> : null}
      {refund ? <SystemRefundPanel caseId={c.caseId} refund={isPhone ? { ...refund, canReissue: false, canRefund: false } : refund} desk={desk} /> : null}

      {c.category === 'WALKUP_COMPENSATION' && canHandle ? <PaperCompensationPanel compensationId={c.targetRef} canSend={act && role === 'cs_lead'} desk={desk} /> : null}

      {!canHandle && !abusePanel && c.status !== 'RESOLVED' ? (
        <p className="t-sm muted" role="note">
          {otherHandlerText(c, role)}
        </p>
      ) : null}
      {canHandle && isPhone ? <BigScreenNote what="건의 배정과 처리" /> : null}
      {act && !abusePanel ? (
        <>
          <AssignmentControls c={c} role={role} myId={myId} mine={mine} busy={busy} canStart={!isOpsMemoCase} onPatch={onPatch} />
          {isDecisionPending || isPanelFirst ? null : <ResolveForm c={c} resultNote={resultNote} busy={busy} canDecide={appealPanel?.canDecide ?? false} overrideResults={overrideResults} onResolve={onResolve} onOpenDecision={onOpenDecision} />}
          {isOpsMemoCase ? <SettlementOpsForm c={c} busy={busy} onPatch={onPatch} /> : null}
        </>
      ) : null}
    </>
  );
}
