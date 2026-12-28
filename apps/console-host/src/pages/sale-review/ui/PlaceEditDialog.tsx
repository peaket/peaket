// SCR-048 공연장 고치기(updateOpsPlace, F-07-3). 바꾼 칸만 보낸다. 이름을 바꾸면 옛 이름을 다른 이름으로 남길 수 있다.
import { useState, type FormEvent } from 'react';
import { OUTCOME_UNKNOWN_TEXT, isOutcomeUnknown } from '@/shared/api/write-outcome';
import { Overlay } from '@/shared/ui/Overlay';
import { namesProblem, type PlaceTarget } from '../model/search-names';
import { ops } from '../model/use-review-desk';

const FIELDS = [
  { key: 'name', label: '이름', max: 100 },
  { key: 'address', label: '주소', max: 200 },
  { key: 'region', label: '지역', max: 100 },
] as const;

export function PlaceEditDialog({ place, onSaved, onClose }: { place: PlaceTarget; onSaved(): void; onClose(): void }) {
  const [form, setForm] = useState({ name: place.name, address: place.address, region: place.region });
  const [isClosed, setClosed] = useState(place.status === 'CLOSED');
  const [keepOldName, setKeepOldName] = useState(true);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const changes = {
    ...Object.fromEntries(FIELDS.filter(({ key }) => form[key].trim() !== place[key]).map(({ key }) => [key, form[key].trim()])),
    ...(isClosed !== (place.status === 'CLOSED') ? { status: isClosed ? ('CLOSED' as const) : ('ACTIVE' as const) } : {}),
  };
  const isRenamed = 'name' in changes;

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const issue =
      (Object.keys(changes).length === 0 && '바꾼 것이 없습니다') || (Object.values<string>(changes).includes('') && '이름·주소·지역은 비울 수 없습니다') || (reason.trim() === '' && '사유를 적어 주세요') || null;
    setProblem(issue);
    if (issue) return;
    setBusy(true);
    try {
      const { updateOpsPlace } = await ops();
      await updateOpsPlace(place.id, { ...changes, ...(isRenamed ? { keepOldNameAsAlias: keepOldName } : {}), reason: reason.trim() }, { headers: { 'If-Match': `"${place.version}"` } });
      onSaved();
    } catch (error) {
      setProblem(isOutcomeUnknown(error) ? OUTCOME_UNKNOWN_TEXT : namesProblem(error));
      setBusy(false);
    }
  };

  return (
    <Overlay onClose={busy ? () => undefined : onClose}>
      <form className="dialog" role="dialog" aria-modal="true" aria-labelledby="sr-place-edit-t" onSubmit={(e) => void save(e)} noValidate>
        <h2 className="dialog-title" id="sr-place-edit-t">공연장 고치기</h2>
        <div className="col" style={{ gap: 10 }}>
          {FIELDS.map((f) => (
            <label className="field" key={f.key}>
              <span className="label">{f.label}</span>
              <input className="input" id={`sr-place-edit-${f.key}`} maxLength={f.max} value={form[f.key]} disabled={busy} onChange={(e) => setForm((p) => ({ ...p, [f.key]: e.target.value }))} />
            </label>
          ))}
          {isRenamed ? (
            <label className="check-row t-sm" htmlFor="sr-place-edit-keep">
              <input className="cb" type="checkbox" id="sr-place-edit-keep" checked={keepOldName} disabled={busy} onChange={(e) => setKeepOldName(e.target.checked)} />
              옛 이름 &apos;{place.name}&apos;으로도 찾을 수 있게 다른 이름으로 남깁니다
            </label>
          ) : null}
          <label className="check-row t-sm" htmlFor="sr-place-edit-closed">
            <input className="cb" type="checkbox" id="sr-place-edit-closed" checked={isClosed} disabled={busy} onChange={(e) => setClosed(e.target.checked)} />
            문을 닫은 공연장입니다. 새 공연에 이을 수 없습니다
          </label>
          <label className="field">
            <span className="label">사유 (필수)</span>
            <input className="input" id="sr-place-edit-reason" value={reason} maxLength={500} disabled={busy} onChange={(e) => setReason(e.target.value)} />
          </label>
        </div>
        {problem ? <p className="error-msg" role="alert">{problem}</p> : null}
        <div className="dialog-actions">
          <button className="btn btn-ghost" type="button" onClick={onClose} disabled={busy}>닫기</button>
          <button className="btn btn-primary" type="submit" disabled={busy}>{busy ? '저장하는 중…' : '저장'}</button>
        </div>
      </form>
    </Overlay>
  );
}
