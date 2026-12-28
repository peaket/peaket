// SCR-045 고른 건 하나의 작업대. 쓰던 글·알림·대화상자가 모두 이 건의 것이라, 부르는 쪽이 key={caseId}로 건마다 새로 연다.
import { ReauthDialog } from '@/features/admin-reauth/ReauthDialog';
import { RetentionHoldPanel } from '@/features/retention-hold';
import { useLayout } from '@/shared/lib/layout';
import { replyAvailability } from '../model/inquiry-reply';
import { canSetHold, retentionTargetOf } from '../model/inquiry-retention';
import { reviewIdOf } from '../model/live';
import { useAppealDecision } from '../model/use-appeal-decision';
import { useCaseDesk } from '../model/use-case-desk';
import type { CaseRead } from '../model/use-case-read';
import { useCaseUpdate } from '../model/use-case-update';
import { useResultNote } from '../model/use-result-note';
import { CaseDetail } from './CaseDetail';
import { DecisionConfirm } from './DecisionConfirm';
import { EntryReviewPanel, HandedOverFrom, OverrideReviewPanel } from './EntryReviewPanel';
import { MerchReturnPanel } from './MerchReturnPanel';
import { inquiryKindOf, needsDecision } from '../model/merch-return';
import { InquiryRecordPanel } from './InquiryRecordPanel';
import { InquiryReplySection } from './InquiryReplySection';
import { InquiryRetentionSection } from './InquiryRetentionSection';
import { ReportedReviewPanel } from './ReportedReviewPanel';

export interface CaseWorkspaceProps {
  caseId: string;
  read: CaseRead;
  role: string;
  myId: string;
  /** 갱신을 보내는 중. 목록의 단추도 함께 잠그므로 화면이 들고 있다 */
  busy: boolean;
  setBusy(busy: boolean): void;
}

export function CaseWorkspace({ caseId, read, role, myId, busy, setBusy }: CaseWorkspaceProps) {
  const isPhone = useLayout() === 'phone';
  const resultNote = useResultNote();
  const desk = useCaseDesk(caseId, resultNote.clearNoteError);
  const update = useCaseUpdate({ desk, resultNote, setBusy });
  const appeal = useAppealDecision({ desk, resultNote, setBusy });
  const { selected } = read;
  if (!selected) return null;

  const { c, version } = selected;
  const { dialog } = appeal;
  const holdTarget = retentionTargetOf(c);
  const reviewId = reviewIdOf(c);
  const reload = () => void desk.loadDetail();
  const { entryReview } = selected;
  const overrideResults = entryReview?.overrideResults ?? null;
  return (
    <>
      <CaseDetail
        c={c}
        appeal={selected.appeal}
        statementDispute={selected.statementDispute}
        read={read}
        role={role}
        myId={myId}
        isPhone={isPhone}
        busy={busy}
        desk={desk}
        resultNote={resultNote}
        onReload={reload}
        onPatch={(body, done) => void update.patch(c, version, body, done)}
        onResolve={(choice) => update.resolve(c, version, choice)}
        onOpenDecision={appeal.openDecision}
        isDecisionPending={(selected.merchReturn !== null && needsDecision(selected.merchReturn)) || overrideResults?.length === 0}
        overrideResults={overrideResults}
      >
        {entryReview && overrideResults ? <OverrideReviewPanel view={entryReview} isOpen={c.status !== 'RESOLVED'} onReload={reload} /> : null}
        {entryReview && !overrideResults ? <EntryReviewPanel view={entryReview} c={c} role={role} isPhone={isPhone} busy={busy} onReload={reload} onHandover={(reason) => void update.handOverToAbuseFlag(c, version, reason)} /> : null}
        {selected.merchReturn ? (
          <MerchReturnPanel
            view={selected.merchReturn}
            canDecide={!isPhone && c.status !== 'RESOLVED' && (role === 'cs_agent' || role === 'cs_lead')}
            busy={busy}
            onReload={reload}
            onDecide={(decision, reason) => void update.decideReturn(c, version, decision, reason)}
          />
        ) : null}
        <HandedOverFrom items={selected.handedOverFrom} />
      </CaseDetail>
      <InquiryRecordPanel record={selected.record} onReload={reload} />
      {holdTarget ? <RetentionHoldPanel reauthDialog={ReauthDialog} target={holdTarget} title="소명 보전 표시" /> : null}
      {selected.retention ? <InquiryRetentionSection c={c} version={version} retention={selected.retention} editable={canSetHold(role, isPhone)} desk={desk} /> : null}
      <InquiryReplySection c={c} availability={replyAvailability({ kind: inquiryKindOf(c), status: c.status, role, phone: isPhone })} desk={desk} />
      {reviewId ? <ReportedReviewPanel reviewId={reviewId} role={role} isEditable={!isPhone} desk={desk} /> : null}
      {dialog ? (
        <DecisionConfirm
          dialog={dialog}
          busy={busy}
          onConfirm={() => void appeal.decide(c, version, dialog.outcome)}
          onCancel={appeal.closeDecision}
          onReload={() => {
            appeal.closeDecision();
            reload();
          }}
        />
      ) : null}
    </>
  );
}
