// SCR-048 공연장 새로 만들기(LCH-080). 열 때마다 요청한 이름과 주소에서 새로 적고, 실패하면 창과 적은 글을 남긴다.
import { useState, type FormEvent } from 'react';
import { Overlay } from '@/shared/ui/Overlay';
import { saleReviewProblem } from '../model/sale-review';
import type { PlaceItem } from '../model/use-approval-draft';
import { ops, type ReviewDesk } from '../model/use-review-desk';

const FIELDS = [
  { key: 'name', label: '이름', max: 100 },
  { key: 'address', label: '주소', max: 200 },
  { key: 'region', label: '지역', max: 100 },
] as const;

export interface CreatePlaceDialogProps {
  initialName: string;
  initialAddress: string;
  desk: ReviewDesk;
  onCreated(created: PlaceItem): void;
  onClose(): void;
}

export function CreatePlaceDialog({ initialName, initialAddress, desk, onCreated, onClose }: CreatePlaceDialogProps) {
  const { setNotice, busy, setBusy } = desk;
  const [form, setForm] = useState({ name: initialName, address: initialAddress, region: '', reason: '' });
  const [problem, setProblem] = useState<string | null>(null);

  const create = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const body = { name: form.name.trim(), address: form.address.trim(), region: form.region.trim(), reason: form.reason.trim() };
    if (Object.values(body).includes('')) {
      setProblem('공연장 이름·주소·지역·사유를 모두 적어 주세요.');
      return;
    }
    setBusy(true);
    setProblem(null);
    try {
      const { createOpsPlace } = await ops();
      const r = await createOpsPlace(body);
      onCreated({ placeId: r.data.placeId, name: body.name, address: body.address });
      onClose();
      setNotice({ tone: 'ok', text: `공연장 '${body.name}' 만들기와 연결을 마쳤습니다.` });
    } catch (error) {
      setProblem(saleReviewProblem(error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Overlay onClose={busy ? () => undefined : onClose}>
      <form className="dialog" role="dialog" aria-modal="true" aria-labelledby="sr-place-t" onSubmit={(e) => void create(e)} noValidate>
        <h2 className="dialog-title" id="sr-place-t">공연장 새로 만들기</h2>
        <p className="t-sm">파트너가 요청한 새 공연장을 만들고 이 공연에 연결합니다. 사유는 감사 기록에 남습니다.</p>
        <div className="col" style={{ gap: 10 }}>
          {FIELDS.map((f) => (
            <div className="field" key={f.key}>
              <label className="label" htmlFor={`sr-place-${f.key}`}>{f.label}</label>
              <input className="input" id={`sr-place-${f.key}`} maxLength={f.max} value={form[f.key]} disabled={busy} onChange={(e) => setForm((p) => ({ ...p, [f.key]: e.target.value }))} />
            </div>
          ))}
          <div className="field">
            <label className="label" htmlFor="sr-place-reason">사유</label>
            <textarea className="textarea" id="sr-place-reason" maxLength={500} value={form.reason} disabled={busy} onChange={(e) => setForm((p) => ({ ...p, reason: e.target.value }))} />
          </div>
        </div>
        {problem ? <p className="error-msg" role="alert">{problem}</p> : null}
        <div className="dialog-actions">
          <button className="btn btn-ghost" type="button" onClick={onClose} disabled={busy}>닫기</button>
          <button className="btn btn-primary" type="submit" disabled={busy}>{busy ? '만드는 중…' : '만들고 연결'}</button>
        </div>
      </form>
    </Overlay>
  );
}
