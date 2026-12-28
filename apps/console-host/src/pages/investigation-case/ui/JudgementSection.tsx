// SCR-071 ⑤ 소명 결과와 판단(이의 접수에서는 이의 판단): 계정마다의 소명 상태·글과 인정·불인정, 표를 받은 분의 진술.
// 판단은 계정 하나씩 이유를 적어 보낸다. 이유가 사건 기록과 고객의 화면에 계정마다 따로 남기 때문이다.
import { useState } from 'react';
import type { UseQueryResult } from '@tanstack/react-query';
import { CaseStatusBadge } from '@peaket/ds/CaseStatusBadge';
import { Widget } from '@peaket/ds/Widget';
import { signalsText } from '@/entities/fraud-case';
import { BigScreenNote } from '@/features/screen-access';
import { kstDateTime } from '@/shared/lib/kst';
import { holdersOf } from '../model/case-events';
import { CASE_APPEAL_LABELS, activeMembers, appealNoticeText, workbenchProblem, type CaseAppeal, type CaseDetail, type CaseMember, type Verdict } from '../model/investigation-case';
import type { PatchCase } from '../model/use-case-patch';
import { JudgementDialog, type JudgementKind } from './JudgementDialog';

export interface JudgementSectionProps {
  detail: CaseDetail;
  appeals: UseQueryResult<readonly CaseAppeal[]>;
  isBusy: boolean;
  isPhone: boolean;
  patch: PatchCase;
}

interface Asking {
  kind: JudgementKind;
  member: CaseMember;
  verdict: Verdict;
}

/** 이 계정에서 지금 판단할 것. 낸 것만, 서버가 그 판단을 받는 상태에서만 판단한다 */
function pendingJudgement(detail: CaseDetail, m: CaseMember): JudgementKind | null {
  if (detail.status === 'APPEAL_PENDING' && m.appealResult === 'SUBMITTED') return 'appeal';
  if (detail.status === 'OBJECTED' && m.objectionResult === 'SUBMITTED') return 'objection';
  return null;
}

export function JudgementSection({ detail, appeals, isBusy, isPhone, patch }: JudgementSectionProps) {
  const [asking, setAsking] = useState<Asking | null>(null);
  const members = activeMembers(detail);
  const removedCount = detail.members.length - members.length;
  const texts = appeals.data ?? [];
  const waiting = members.filter((m) => pendingJudgement(detail, m) !== null).length;

  return (
    <Widget title={detail.status === 'OBJECTED' ? '이의 판단' : '소명 결과와 판단'} bodyGap={12}>
      {waiting > 0 ? <p className="t-sm">판단을 기다리는 {detail.status === 'OBJECTED' ? '이의' : '소명'} {waiting}건 · 계정마다 이유를 적어 판단합니다</p> : null}
      {appeals.isError ? (
        <div className="banner banner-warning" role="alert">
          <div className="banner-body">소명 글을 읽지 못했습니다. {workbenchProblem(appeals.error)}</div>
          <button className="btn btn-outline btn-sm" type="button" onClick={() => void appeals.refetch()}>다시 시도</button>
        </div>
      ) : null}
      <ul className="col" style={{ gap: 8 }} aria-label="계정별 소명 결과">
        {members.map((m) => (
          <MemberCard
            key={m.accountId}
            member={m}
            appeals={texts.filter((a) => a.accountId === m.accountId)}
            judging={isPhone ? null : pendingJudgement(detail, m)}
            isBusy={isBusy}
            onJudge={(kind, verdict) => setAsking({ kind, member: m, verdict })}
          />
        ))}
      </ul>
      {removedCount > 0 ? <p className="t-xs muted">묶음에서 뺀 계정 {removedCount}개는 보이지 않습니다. 뺀 이유는 사건 기록에 있습니다.</p> : null}
      <HolderStatements detail={detail} appeals={texts} />
      {detail.status === 'OBJECTED' ? <p className="t-xs muted">이의를 인정하면 이용 제한은 풀기 승인을 요청하고, 취소한 표는 우선 구매나 보상으로 되돌립니다</p> : null}
      {isPhone && waiting > 0 ? <BigScreenNote what={`${detail.status === 'OBJECTED' ? '이의' : '소명'} 판단은 태블릿이나 데스크톱에서 합니다`} /> : null}
      {asking ? (
        <JudgementDialog
          {...asking}
          isUnread={!texts.some((a) => a.accountId === asking.member.accountId && a.type === (asking.kind === 'appeal' ? 'APPEAL' : 'OBJECTION') && a.body !== null)}
          isBusy={isBusy}
          patch={patch}
          onClose={() => setAsking(null)}
        />
      ) : null}
    </Widget>
  );
}

interface MemberCardProps {
  member: CaseMember;
  appeals: readonly CaseAppeal[];
  judging: JudgementKind | null;
  isBusy: boolean;
  onJudge(kind: JudgementKind, verdict: Verdict): void;
}

function MemberCard({ member: m, appeals, judging, isBusy, onJudge }: MemberCardProps) {
  const isLockExpired = !m.transferLocked && m.lockExpiresAt !== null && Date.parse(m.lockExpiresAt) <= Date.now();
  return (
    <li className="card-flat pad col" style={{ gap: 6 }}>
      <div className="row between wrap" style={{ gap: 6 }}>
        <span className="t-sm fw-b">{m.label} · 표 {m.ticketCount}장</span>
        <span className="row wrap" style={{ gap: 4 }}>
          <CaseStatusBadge variant="appeal" value={m.appealResult} />
          <ObjectionBadge value={m.objectionResult} />
          {isLockExpired ? <span className="badge badge-outline">잠금 풀림</span> : null}
        </span>
      </div>
      <p className="t-xs muted">근거 신호 {signalsText(m.signals)}{m.addedBy === 'INVESTIGATOR' ? ' · 조사관이 더함' : ''}</p>
      {m.restrictedUntil ? <p className="t-xs tx-warning">이용 제한 중 · {kstDateTime(m.restrictedUntil)}까지</p> : null}
      {m.appealResult === 'NOT_REQUESTED' ? null : <p className="t-xs muted">{appealNoticeText(m)}</p>}
      <AppealTexts appeals={appeals} />
      {judging ? (
        <div className="row wrap" style={{ gap: 6 }}>
          <button className="btn btn-secondary btn-sm" type="button" disabled={isBusy} aria-label={`${m.label} ${judging === 'appeal' ? '소명' : '이의'} 인정`} onClick={() => onJudge(judging, 'ACCEPTED')}>인정</button>
          <button className="btn btn-outline btn-sm" type="button" disabled={isBusy} aria-label={`${m.label} ${judging === 'appeal' ? '소명 불인정' : '이의 기각'}`} onClick={() => onJudge(judging, 'REJECTED')}>{judging === 'appeal' ? '불인정' : '기각'}</button>
        </div>
      ) : null}
    </li>
  );
}

function ObjectionBadge({ value }: { value: string }) {
  if (value === 'SUBMITTED') return <span className="badge badge-warning">이의 접수</span>;
  if (value === 'ACCEPTED') return <span className="badge badge-success">이의 인정</span>;
  if (value === 'REJECTED') return <span className="badge badge-danger">이의 기각</span>;
  return null;
}

function AppealTexts({ appeals }: { appeals: readonly CaseAppeal[] }) {
  return appeals.map((a) => (
    <section key={a.appealId} className="col" style={{ gap: 2 }} aria-label={CASE_APPEAL_LABELS[a.type]}>
      <span className="t-xs muted">{CASE_APPEAL_LABELS[a.type]} · {kstDateTime(a.submittedAt)} 제출</span>
      {a.body === null ? <span className="t-xs tx-warning">글을 읽지 못했습니다. 화면을 새로 고쳐 다시 불러와 주세요</span> : <blockquote className="t-sm fraud-prose">{a.body}</blockquote>}
    </section>
  ));
}

/** 표를 받아 가진 분은 사건 계정이 아니라 판단이 없다. 진술은 표를 취소 대상에 넣을지 정할 때 참고한다(ADR-0173 결정 4) */
function HolderStatements({ detail, appeals }: { detail: CaseDetail; appeals: readonly CaseAppeal[] }) {
  const statements = appeals.filter((a) => a.type === 'HOLDER_STATEMENT');
  const holders = [...holdersOf(detail.events)];
  if (holders.length === 0 && statements.length === 0) return null;
  const answered = new Set(statements.map((s) => s.accountId));
  return (
    <div className="col" style={{ gap: 6 }}>
      <h3 className="eyebrow">받은 사람의 진술</h3>
      {holders.map(([accountId, ticketCount], i) => (
        <p key={accountId} className="row between t-sm" style={{ gap: 8 }}>
          <span>받은 분 {i + 1} · 가진 표 {ticketCount}장</span>
          <span className={answered.has(accountId) ? 'badge badge-primary' : 'badge'}>{answered.has(accountId) ? '냄' : '기다림'}</span>
        </p>
      ))}
      <AppealTexts appeals={statements} />
    </div>
  );
}
