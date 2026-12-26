// SCR-046 예매 제한(BOOKING_RESTRICTION)의 카드와 판단(계획 F-06-4-console §2.1). 확인·반려는 cs_lead만 한다(ADR-0422 결정 4).
import { useState } from 'react';
import { restrictionApproveBody, restrictionDecisionOf, restrictionRejectIssue, type RestrictionSummary } from '../model/booking-restriction';
import { restrictionFailureOf } from '../model/decision-failure';
import type { Actor, ApprovalView } from '../model/live';
import type { ApprovalDesk } from '../model/use-approval-desk';
import { ApprovalReauth } from './ApprovalReauth';
import { BookingRestrictionActions } from './BookingRestrictionActions';
import { BookingRestrictionCard } from './BookingRestrictionCard';

export interface BookingRestrictionDecisionProps {
  view: ApprovalView;
  summary: RestrictionSummary;
  actor: Actor | null;
  desk: ApprovalDesk;
}

export function BookingRestrictionDecision({ view, summary, actor, desk }: BookingRestrictionDecisionProps) {
  const [reason, setReason] = useState('');
  const [rejectReason, setRejectReason] = useState('');
  const { busy } = desk;
  const decision = actor ? restrictionDecisionOf(view, actor) : { approve: false, reject: false, withdraw: false };

  const approve = (reauthToken?: string) => {
    if (!decision.approve) return;
    void desk.approve(
      {
        body: restrictionApproveBody(reason),
        doneText: () => (summary.branch === 'APPEAL' ? '소명을 받아들였습니다. 두 곳에 반영되면 완료됩니다.' : '확인했습니다. 두 곳에 반영되면 완료됩니다.'),
        failureOf: restrictionFailureOf,
      },
      reauthToken,
    );
  };

  const reject = async () => {
    if (busy || !decision.reject) return;
    const issue = restrictionRejectIssue(rejectReason);
    if (issue) {
      desk.refuse(issue);
      return;
    }
    await desk.reject({ body: { reason: rejectReason.trim() }, doneText: '반려했습니다. 예매 제한은 바뀌지 않았습니다.', failureOf: restrictionFailureOf });
  };

  return (
    <>
      <BookingRestrictionCard view={view} summary={summary} />
      <BookingRestrictionActions
        summary={summary}
        decision={decision}
        ownRequest={view.status === 'PENDING_APPROVAL' && view.requestedBy?.adminAccountId === actor?.accountId}
        role={actor?.role ?? ''}
        busy={busy}
        reason={reason}
        rejectReason={rejectReason}
        rejectReady={restrictionRejectIssue(rejectReason) === null}
        onReason={setReason}
        onRejectReason={setRejectReason}
        onApprove={() => approve()}
        onReject={() => void reject()}
      />
      <ApprovalReauth desk={desk} kind={view.kind} onDone={approve} />
    </>
  );
}
