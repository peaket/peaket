// 내리기·되돌리기의 근거와 까닭. 둘 다 있어야 보낸다.
import { type FormEvent, useState } from 'react';
import type { ImageTakedownBasis } from '@peaket/api-client/model';
import type { ImageAction, OpsImage } from '../model/image-queries';
import { BASIS_LABEL, imageName, REASON_MAX } from '../model/labels';

export function ActionForm({ image, busy, onSubmit, onCancel }: { image: OpsImage; busy: boolean; onSubmit: (action: ImageAction) => void; onCancel: () => void }) {
  const [basis, setBasis] = useState<ImageTakedownBasis | ''>('');
  const [reason, setReason] = useState('');
  const [issue, setIssue] = useState<string | null>(null);
  const isRestore = image.takenDownAt !== null;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const text = reason.trim();
    if (!isRestore && basis === '') return setIssue('근거를 골라 주세요');
    if (text === '') return setIssue('까닭을 적어 주세요');
    setIssue(null);
    onSubmit(isRestore || basis === '' ? { kind: 'RESTORE', reason: text } : { kind: 'TAKE_DOWN', basis, reason: text });
  };
  return (
    <form className="col" style={{ gap: 8 }} onSubmit={submit} noValidate aria-label={`${imageName(image)} ${isRestore ? '되돌리기' : '내리기'}`}>
      <p className="t-sm">
        {isRestore
          ? '같은 주소로 다시 공개합니다.'
          : `공연 상세·검색·홈에서 바로 빠집니다. 판매는 이어집니다.${image.kind === 'POSTER' ? ' 새 포스터를 올릴 때까지 파트너는 판매 승인을 요청할 수 없습니다.' : ''}`}{' '}
        파트너에게 알립니다.
      </p>
      {isRestore ? null : (
        <label className="field">
          <span className="field-label">근거</span>
          <select className="input" value={basis} required onChange={(e) => setBasis(e.target.value as ImageTakedownBasis | '')}>
            <option value="">골라 주세요</option>
            {(Object.keys(BASIS_LABEL) as ImageTakedownBasis[]).map((b) => (
              <option key={b} value={b}>
                {BASIS_LABEL[b]}
              </option>
            ))}
          </select>
        </label>
      )}
      <label className="field">
        <span className="field-label">까닭(파트너에게 200자까지 보입니다. 신고한 사람을 알 수 있는 말은 적지 마세요)</span>
        <textarea className="input" rows={2} value={reason} maxLength={REASON_MAX} required onChange={(e) => setReason(e.target.value)} />
      </label>
      {issue ? (
        <p className="t-sm" role="alert">
          {issue}
        </p>
      ) : null}
      <div className="row wrap" style={{ gap: 8 }}>
        <button className={isRestore ? 'btn btn-primary' : 'btn btn-danger'} type="submit" disabled={busy}>
          {isRestore ? '되돌립니다' : '내립니다'}
        </button>
        <button className="btn btn-outline" type="button" disabled={busy} onClick={onCancel}>
          닫기
        </button>
      </div>
    </form>
  );
}
