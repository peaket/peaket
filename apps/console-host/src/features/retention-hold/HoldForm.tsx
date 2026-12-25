// 보전 표시 걸기. 근거 문서 번호와 까닭이 없으면 보내지 않는다.
import { type FormEvent, useState } from 'react';
import { draftIssue, KIND_LABEL, REASON_LABEL, REF_LABEL, SCOPE_NOTE, type HoldDraft, type HoldReason, type HoldTargetKind } from './model';

/** target을 주면 그 기록에만 건다. 없으면 종류와 번호를 직접 적는다(탈퇴한 회원의 기록은 팬 조회에 나오지 않는다) */
export function HoldForm({ target, busy, onSubmit }: { target?: { kind: HoldTargetKind; id: string }; busy: boolean; onSubmit: (d: HoldDraft) => void }) {
  const [draft, setDraft] = useState<HoldDraft>({ targetKind: target?.kind ?? 'ORDER', targetRef: target?.id ?? '', reason: '', documentRef: '', note: '' });
  const [issue, setIssue] = useState<string | null>(null);
  const put = (patch: Partial<HoldDraft>) => setDraft((d) => ({ ...d, ...patch }));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const found = draftIssue(draft);
    setIssue(found);
    if (!found) onSubmit(draft);
  };
  return (
    <form className="col" style={{ gap: 8 }} onSubmit={submit} noValidate>
      {target ? null : (
        <>
          <label className="field">
            <span className="field-label">보전할 기록</span>
            <select className="input" value={draft.targetKind} onChange={(e) => put({ targetKind: e.target.value as HoldTargetKind })}>
              {(Object.keys(KIND_LABEL) as HoldTargetKind[]).map((k) => (
                <option key={k} value={k}>
                  {KIND_LABEL[k]}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="field-label">{REF_LABEL[draft.targetKind]}</span>
            <input className="input" value={draft.targetRef} maxLength={64} required onChange={(e) => put({ targetRef: e.target.value })} />
          </label>
          {SCOPE_NOTE[draft.targetKind] ? <p className="t-sm">{SCOPE_NOTE[draft.targetKind]}</p> : null}
        </>
      )}
      <label className="field">
        <span className="field-label">사유</span>
        <select className="input" value={draft.reason} required onChange={(e) => put({ reason: e.target.value as HoldReason | '' })}>
          <option value="">골라 주세요</option>
          {(Object.keys(REASON_LABEL) as HoldReason[]).map((r) => (
            <option key={r} value={r}>
              {REASON_LABEL[r]}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        <span className="field-label">근거 문서 번호(사건 번호, 공문 번호)</span>
        <input className="input" value={draft.documentRef} maxLength={100} required onChange={(e) => put({ documentRef: e.target.value })} />
      </label>
      <label className="field">
        <span className="field-label">까닭(이름과 연락처는 적지 마세요)</span>
        <textarea className="input" rows={2} value={draft.note} maxLength={1000} required onChange={(e) => put({ note: e.target.value })} />
      </label>
      {issue ? (
        <p className="t-sm" role="alert">
          {issue}
        </p>
      ) : null}
      <button className="btn btn-primary" type="submit" disabled={busy}>
        보전 표시 걸기
      </button>
    </form>
  );
}
