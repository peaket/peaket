// SCR-071 계정과 사건 기록: 계정마다의 제외·소명/이의 판단, 조사관 의견과 메모, 지난 기록.
import { toKstInput } from '@/shared/lib/kst-input';
import { appealNoticeText, appealResultText, CASE_APPEAL_LABELS, objectionResultText, type CaseAppeal, type CaseDetail, type CaseMember } from '../model/investigation-case';
import type { CaseEdit, Decision } from '../model/use-case-edit';

export interface CaseRecordSectionProps {
  detail: CaseDetail;
  edit: CaseEdit;
  /** 읽지 못했으면 null */
  appeals: readonly CaseAppeal[] | null;
  appealsNotice: string;
}

function AppealTexts({ appeals }: { appeals: readonly CaseAppeal[] }) {
  return appeals.map((a) => (
    <section key={a.appealId} className="col" style={{ gap: 2 }} aria-label={CASE_APPEAL_LABELS[a.type]}>
      <span className="t-xs muted">{CASE_APPEAL_LABELS[a.type]} · {toKstInput(a.submittedAt).replace('T', ' ')} KST 제출</span>
      {a.body === null ? <span className="t-xs">글을 읽지 못했습니다. 다시 불러와 주세요</span> : <blockquote className="t-sm" style={{ whiteSpace: 'pre-wrap' }}>{a.body}</blockquote>}
    </section>
  ));
}

function MemberCard({ member: m, edit, appeals }: { member: CaseMember; edit: CaseEdit; appeals: readonly CaseAppeal[] }) {
  // 낸 것만 판단할 수 있다. 서버도 내지 않은 소명·이의의 판단을 거절한다
  const isAwaitingDecision = m.appealResult === 'SUBMITTED';
  return (
    <li className="card-flat pad col" style={{ gap: 4 }}>
      <span>{m.label} · 표 {m.ticketCount}장 · 소명 {appealResultText(m.appealResult)} · 이의 {objectionResultText(m.objectionResult)}</span>
      <span className="t-xs muted">추가 {m.addedBy}{m.removed ? ' · 제외됨' : ''}</span>
      {m.appealResult === 'NOT_REQUESTED' ? null : <span className="t-xs muted">{appealNoticeText(m)}</span>}
      <AppealTexts appeals={appeals} />
      {!m.removed ? (
        <label className="check-row">
          <input className="cb" type="checkbox" checked={edit.removal.includes(m.accountId)} onChange={(e) => edit.remove(m.accountId, e.target.checked)} />
          이 계정 빼기
        </label>
      ) : null}
      {isAwaitingDecision ? (
        <select className="input input-sm" value={edit.appealDecision[m.accountId] ?? ''} onChange={(e) => edit.decideAppeal(m.accountId, e.target.value as Decision)} aria-label={`${m.label} 소명 판단`}>
          <option value="">소명 판단 안 함</option>
          <option value="ACCEPTED">인정</option>
          <option value="REJECTED">불인정</option>
        </select>
      ) : null}
      {m.objectionResult === 'SUBMITTED' ? (
        <select className="input input-sm" value={edit.objectionDecision[m.accountId] ?? ''} onChange={(e) => edit.decideObjection(m.accountId, e.target.value as Decision)} aria-label={`${m.label} 이의 판단`}>
          <option value="">이의 판단 안 함</option>
          <option value="ACCEPTED">인정</option>
          <option value="REJECTED">기각</option>
        </select>
      ) : null}
    </li>
  );
}

export function CaseRecordSection({ detail, edit, appeals, appealsNotice }: CaseRecordSectionProps) {
  const memberIds = new Set(detail.members.map((m) => m.accountId));
  // 받은 사람은 사건 계정이 아니라 계정 카드가 없다
  const statements = (appeals ?? []).filter((a) => !memberIds.has(a.accountId));
  return (
    <section className="widget">
      <h2 className="t-sm fw-b">계정과 사건 기록</h2>
      <ul className="col" style={{ gap: 8 }}>
        {detail.members.map((m) => <MemberCard key={m.accountId} member={m} edit={edit} appeals={(appeals ?? []).filter((a) => a.accountId === m.accountId)} />)}
      </ul>
      {appeals === null ? <p role="alert">소명 글을 읽지 못했습니다. {appealsNotice}</p> : null}
      {statements.length > 0 ? <AppealTexts appeals={statements} /> : null}
      <div className="col" style={{ gap: 8 }}>
        <textarea className="textarea" value={edit.opinion} onChange={(e) => edit.setOpinion(e.target.value)} aria-label="조사관 의견" />
        <input className="input" value={edit.note} onChange={(e) => edit.setNote(e.target.value)} placeholder="메모·판단 이유" aria-label="사건 메모" />
        {detail.members.some((m) => m.objectionResult === 'SUBMITTED') ? <p className="t-xs muted">이의를 판단하면 메모·판단 이유가 고객에게 그대로 보입니다</p> : null}
        <button className="btn btn-primary" type="button" disabled={edit.isBusy} onClick={() => void edit.save()}>사건 고치기</button>
      </div>
      <ul className="col" style={{ gap: 4 }}>
        {detail.events.map((e) => (
          <li key={e.seq} className="t-xs">{e.seq}. {e.kind} · {e.actorId ?? '시스템'} · {e.note ?? ''} · {e.occurredAt}</li>
        ))}
      </ul>
    </section>
  );
}
