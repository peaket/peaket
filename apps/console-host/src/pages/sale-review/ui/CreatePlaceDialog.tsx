// SCR-048 공연장 새로 만들기(LCH-080). 열 때마다 요청한 이름에서 새로 적는다.
import { useState } from 'react';
import { Overlay } from '@/shared/ui/Overlay';
import { saleReviewProblem } from '../model/sale-review';
import type { PlaceItem } from '../model/use-approval-draft';
import { ops, type ReviewDesk } from '../model/use-review-desk';

export interface CreatePlaceDialogProps {
  initialName: string;
  desk: ReviewDesk;
  onCreated(created: PlaceItem): void;
  onClose(): void;
}

export function CreatePlaceDialog({ initialName, desk, onCreated, onClose }: CreatePlaceDialogProps) {
  const { setNotice, busy, setBusy } = desk;
  const [form, setForm] = useState({ name: initialName, address: '', region: '', reason: '' });

  const create = async () => {
    const name = form.name.trim();
    const address = form.address.trim();
    const region = form.region.trim();
    const reason = form.reason.trim();
    if (name === '' || address === '' || region === '' || reason === '') {
      setNotice({ tone: 'bad', text: '공연장 이름·주소·지역·사유를 모두 적어 주세요.' });
      return;
    }
    if (busy) return;
    setBusy(true);
    try {
      const { createOpsPlace } = await ops();
      const r = await createOpsPlace({ name, address, region, reason });
      onCreated({ placeId: r.data.placeId, name, address });
      onClose();
      setNotice({ tone: 'ok', text: `공연장 '${name}'을(를) 만들고 연결했습니다.` });
    } catch (e) {
      setNotice({ tone: 'bad', text: saleReviewProblem(e).message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Overlay onClose={onClose}>
      <div className="dialog" role="dialog" aria-modal="true" aria-labelledby="sr-place-t">
        <h2 className="dialog-title" id="sr-place-t">공연장 새로 만들기</h2>
        <p className="t-sm">파트너가 요청한 새 공연장을 만들고 이 공연에 연결합니다. 사유는 감사 기록에 남습니다.</p>
        <div className="col" style={{ gap: 10 }}>
          <div className="field">
            <label className="label" htmlFor="sr-place-name">이름</label>
            <input className="input" id="sr-place-name" maxLength={100} value={form.name} disabled={busy} onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))} />
          </div>
          <div className="field">
            <label className="label" htmlFor="sr-place-address">주소</label>
            <input className="input" id="sr-place-address" maxLength={200} value={form.address} disabled={busy} onChange={(e) => setForm((p) => ({ ...p, address: e.target.value }))} />
          </div>
          <div className="field">
            <label className="label" htmlFor="sr-place-region">지역</label>
            <input className="input" id="sr-place-region" maxLength={100} value={form.region} disabled={busy} onChange={(e) => setForm((p) => ({ ...p, region: e.target.value }))} />
          </div>
          <div className="field">
            <label className="label" htmlFor="sr-place-reason">사유</label>
            <textarea className="input" id="sr-place-reason" maxLength={500} value={form.reason} disabled={busy} onChange={(e) => setForm((p) => ({ ...p, reason: e.target.value }))} />
          </div>
        </div>
        <div className="dialog-actions">
          <button className="btn btn-ghost" type="button" onClick={onClose}>닫기</button>
          <button className="btn btn-primary" type="button" disabled={busy} onClick={() => void create()}>만들고 연결</button>
        </div>
      </div>
    </Overlay>
  );
}
