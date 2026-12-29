// SCR-047 반려. 판정 전이면 요청을 끝내고, 판정 뒤면 commander의 재판정으로 돌려보낸다. 실패하면 창과 쓰던 사유를 남긴다.
import { useState, type FormEvent } from 'react';
import { OUTCOME_UNKNOWN_TEXT } from '@/shared/api/write-outcome';
import { Overlay } from '@/shared/ui/Overlay';
import type { CancellationDesk } from '../model/use-cancellation-desk';

export interface RejectDialogProps {
  requestId: string;
  isJudged: boolean;
  desk: CancellationDesk;
  onClose(): void;
}

export function RejectDialog({ requestId, isJudged, desk, onClose }: RejectDialogProps) {
  const { busy, setBusy, setNotice, refreshAfter, writeProblemOf } = desk;
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState<string | null>(null);

  const reject = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (!reason.trim()) {
      setProblem('반려 사유를 적어 주세요');
      return;
    }
    setBusy('reject');
    setNotice(null);
    setProblem(null);
    try {
      const { createOpsEventCancellationRejection } = await import('@peaket/api-client/endpoints/ops');
      await createOpsEventCancellationRejection(requestId, { reason: reason.trim() });
      onClose();
      await refreshAfter('반려했습니다.');
    } catch (error) {
      const text = await writeProblemOf(error);
      setProblem(text);
      // 답을 듣지 못한 사이 반려됐으면 다시 읽은 화면에서 이 창이 사라진다. 그때도 까닭이 남게 화면에도 적는다
      if (text === OUTCOME_UNKNOWN_TEXT) setNotice({ tone: 'bad', text });
    } finally {
      setBusy(null);
    }
  };

  return (
    <Overlay onClose={busy ? () => undefined : onClose}>
      <form className="dialog" role="dialog" aria-modal="true" aria-labelledby="cx-reject-t" aria-describedby="cx-reject-d" onSubmit={(e) => void reject(e)} noValidate>
        <h2 className="dialog-title" id="cx-reject-t">
          {isJudged ? '판정을 반려합니다' : '요청을 반려합니다'}
        </h2>
        <p className="t-sm" id="cx-reject-d">
          {isJudged ? '미리보기를 지우고 총괄 책임자가 다시 판정하게 돌려보냅니다. 사유는 판정자와 감사 기록에 보입니다.' : '이 요청은 끝나고, 미뤄 둔 환급이 다시 나갑니다. 사유는 파트너에게 보입니다.'}
        </p>
        <label className="field">
          <span className="label">반려 사유 (필수)</span>
          <textarea className="textarea" rows={3} value={reason} maxLength={1000} disabled={busy !== null} onChange={(e) => setReason(e.target.value)} />
        </label>
        {problem ? (
          <p className="error-msg" role="alert">
            {problem}
          </p>
        ) : null}
        <div className="dialog-actions">
          <button className="btn btn-ghost" type="button" onClick={onClose} disabled={busy !== null}>
            닫기
          </button>
          <button className="btn btn-danger" type="submit" disabled={busy !== null}>
            {busy === 'reject' ? '반려하는 중…' : '반려합니다'}
          </button>
        </div>
      </form>
    </Overlay>
  );
}
