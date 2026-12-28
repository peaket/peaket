// 보전 표시 한 건. 푸는 것은 두 사람이 한다: 한 사람이 까닭을 적어 요청하고, 다른 팀장이 확인한다.
import { useId, useState } from 'react';
import { canConfirmRelease, canRequestRelease, KIND_LABEL, REASON_LABEL, SCOPE_NOTE, STATUS_LABEL, type HoldViewer, type RetentionHoldView } from './model';

export function HoldCard({ hold: h, viewer, busy, onRequest, onConfirm }: { hold: RetentionHoldView; viewer: HoldViewer; busy: boolean; onRequest: (note: string) => void; onConfirm: () => void }) {
  const [note, setNote] = useState('');
  const id = useId();
  return (
    <article aria-labelledby={id} className="card-flat pad col" style={{ gap: 6 }}>
      <h4 className="t-sm fw-b" id={id}>
        {KIND_LABEL[h.targetKind]} · {STATUS_LABEL[h.status]}
      </h4>
      <p className="t-xs muted" title={h.targetId}>
        기록 번호 …{h.targetId.slice(-6)}
      </p>
      {SCOPE_NOTE[h.targetKind] ? <p className="t-xs">이 회차에 온 모든 관객의 기록이 대상입니다.</p> : null}
      <p className="t-sm">
        {REASON_LABEL[h.reason]} · 근거 문서 {h.documentRef} · {h.createdText}에 걸음
      </p>
      <p className="t-sm">{h.note}</p>
      {h.overdue ? (
        <p className="t-sm" role="note">
          건 지 1년이 지났습니다. 분쟁이나 수사가 끝났으면 풀어 주세요.
        </p>
      ) : null}
      {h.releaseNote ? <p className="t-sm">푸는 까닭: {h.releaseNote}</p> : null}
      {canRequestRelease(h, viewer) ? (
        <form
          className="row wrap"
          style={{ gap: 8, alignItems: 'flex-end' }}
          onSubmit={(e) => {
            e.preventDefault();
            if (note.trim() !== '') onRequest(note);
          }}
        >
          <label className="field" style={{ flex: '1 1 240px' }}>
            <span className="field-label">푸는 까닭</span>
            <input className="input" value={note} maxLength={1000} required onChange={(e) => setNote(e.target.value)} />
          </label>
          <button className="btn btn-outline" type="submit" disabled={busy || note.trim() === ''}>
            풀기 요청
          </button>
        </form>
      ) : null}
      {h.status === 'RELEASE_REQUESTED' ? (
        canConfirmRelease(h, viewer) ? (
          <div className="row wrap" style={{ gap: 8 }}>
            <p className="t-sm">풀면 보관 기한이 지난 기록은 다음 정비 때 지워집니다. 되돌릴 수 없어 다시 인증합니다.</p>
            <button className="btn btn-danger" type="button" disabled={busy} onClick={onConfirm}>
              풀기 확인
            </button>
          </div>
        ) : (
          <p className="t-sm muted">{h.releaseRequestedBy === viewer.accountId ? '풀기를 요청했습니다. 다른 commander나 CS 팀장이 확인하면 풀립니다' : 'commander나 CS 팀장이 확인하면 풀립니다'}</p>
        )
      ) : null}
    </article>
  );
}
