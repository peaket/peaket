// SCR-071 계정과 사건 기록: 계정마다의 제외·소명/이의 판단, 조사관 의견과 메모, 지난 기록.
import { appealNoticeText, appealResultText, type CaseDetail, type CaseMember } from '../model/investigation-case';
import type { CaseEdit, Decision } from '../model/use-case-edit';

export interface CaseRecordSectionProps {
  detail: CaseDetail;
  edit: CaseEdit;
}

function MemberCard({ member: m, edit }: { member: CaseMember; edit: CaseEdit }) {
  const isAwaitingDecision = m.appealResult === 'SUBMITTED' || m.appealResult === 'PENDING';
  return (
    <li className="card-flat pad col" style={{ gap: 4 }}>
      <span>{m.label} · 표 {m.ticketCount}장 · 소명 {appealResultText(m.appealResult)} · 이의 {m.appealResult === 'REJECTED' ? '기각' : '-'}</span>
      <span className="t-xs muted">추가 {m.addedBy}{m.removed ? ' · 제외됨' : ''}</span>
      {m.appealResult === 'NOT_REQUESTED' ? null : <span className="t-xs muted">{appealNoticeText(m)}</span>}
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
      <select className="input input-sm" value={edit.objectionDecision[m.accountId] ?? ''} onChange={(e) => edit.decideObjection(m.accountId, e.target.value as Decision)} aria-label={`${m.label} 이의 판단`}>
        <option value="">이의 판단 안 함</option>
        <option value="ACCEPTED">인정</option>
        <option value="REJECTED">기각</option>
      </select>
    </li>
  );
}

export function CaseRecordSection({ detail, edit }: CaseRecordSectionProps) {
  return (
    <section className="widget">
      <h2 className="t-sm fw-b">계정과 사건 기록</h2>
      <ul className="col" style={{ gap: 8 }}>
        {detail.members.map((m) => <MemberCard key={m.accountId} member={m} edit={edit} />)}
      </ul>
      <div className="col" style={{ gap: 8 }}>
        <textarea className="textarea" value={edit.opinion} onChange={(e) => edit.setOpinion(e.target.value)} aria-label="조사관 의견" />
        <input className="input" value={edit.note} onChange={(e) => edit.setNote(e.target.value)} placeholder="메모·판단 이유" aria-label="사건 메모" />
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
