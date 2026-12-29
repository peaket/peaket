// SCR-048 아티스트 새로 만들기(LCH-080). 열 때마다 사유를 새로 적고, 실패하면 창과 적은 글을 남긴다.
import { useState, type FormEvent } from 'react';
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
  const [problem, setProblem] = useState<string | null>(null);

  const create = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (reason.trim() === '') {
      setProblem('새로 만들 사유를 적어 주세요.');
      return;
    }
    setBusy(true);
    setProblem(null);
    try {
      const { createOpsArtist } = await ops();
      const r = await createOpsArtist({ name, reason: reason.trim() });
      onCreated({ artistId: r.data.artistId, name });
      onClose();
      setNotice({ tone: 'ok', text: `아티스트 '${name}'를 만들고 연결했습니다.` });
    } catch (error) {
      setProblem(saleReviewProblem(error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Overlay onClose={busy ? () => undefined : onClose}>
      <form className="dialog" role="dialog" aria-modal="true" aria-labelledby="sr-artist-t" onSubmit={(e) => void create(e)} noValidate>
        <h2 className="dialog-title" id="sr-artist-t">아티스트 새로 만들기</h2>
        <p className="t-sm">&apos;{name}&apos; 이름으로 아티스트를 만들고 이 공연에 연결합니다. 사유는 감사 기록에 남습니다.</p>
        <div className="field">
          <label className="label" htmlFor="sr-artist-reason">사유 <span className="opt">(필수)</span></label>
          <textarea className="textarea" id="sr-artist-reason" maxLength={500} value={reason} disabled={busy} onChange={(e) => setReason(e.target.value)} />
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
