// SCR-048 아티스트 새로 만들기(LCH-080). 열 때마다 사유를 새로 적는다.
import { useState } from 'react';
import { Overlay } from '@/shared/ui/Overlay';
import { saleReviewProblem } from '../model/sale-review';
import { ops, type ReviewDesk } from '../model/use-review-desk';

export interface ArtistItem {
  artistId: string;
  name: string;
}

export interface CreateArtistDialogProps {
  name: string;
  desk: ReviewDesk;
  onCreated(created: ArtistItem): void;
  onClose(): void;
}

export function CreateArtistDialog({ name, desk, onCreated, onClose }: CreateArtistDialogProps) {
  const { setNotice, busy, setBusy } = desk;
  const [reason, setReason] = useState('');

  const create = async () => {
    const trimmed = reason.trim();
    if (trimmed === '') {
      setNotice({ tone: 'bad', text: '새로 만들 사유를 적어 주세요.' });
      return;
    }
    if (busy) return;
    setBusy(true);
    try {
      const { createOpsArtist } = await ops();
      const r = await createOpsArtist({ name, reason: trimmed });
      onCreated({ artistId: r.data.artistId, name });
      onClose();
      setNotice({ tone: 'ok', text: `아티스트 '${name}'를 만들고 연결했습니다.` });
    } catch (e) {
      setNotice({ tone: 'bad', text: saleReviewProblem(e).message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Overlay onClose={onClose}>
      <div className="dialog" role="dialog" aria-modal="true" aria-labelledby="sr-artist-t">
        <h2 className="dialog-title" id="sr-artist-t">아티스트 새로 만들기</h2>
        <p className="t-sm">'{name}' 이름으로 아티스트를 만들고 이 공연에 연결합니다. 사유는 감사 기록에 남습니다.</p>
        <div className="field">
          <label className="label" htmlFor="sr-artist-reason">사유 <span className="opt">(필수)</span></label>
          <textarea className="input" id="sr-artist-reason" maxLength={500} value={reason} disabled={busy} onChange={(e) => setReason(e.target.value)} />
        </div>
        <div className="dialog-actions">
          <button className="btn btn-ghost" type="button" onClick={onClose}>닫기</button>
          <button className="btn btn-primary" type="button" disabled={busy || reason.trim() === ''} onClick={() => void create()}>만들고 연결</button>
        </div>
      </div>
    </Overlay>
  );
}
