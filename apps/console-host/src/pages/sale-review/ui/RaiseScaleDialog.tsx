// SCR-048 승인 뒤 회차 규모 올리기(ADR-0078, LCH-090). 열 때마다 새로 고른다.
import { useState } from 'react';
import { Overlay } from '@/shared/ui/Overlay';
import { scaleChangeBody, scaleProblem, scaleRaiseIssues, type ShowScale } from '../model/sale-review';
import { ops, type ReviewDesk } from '../model/use-review-desk';

export interface RaiseTarget {
  eventId: string;
  current: ShowScale;
}

export function RaiseScaleDialog({ target, desk, onClose }: { target: RaiseTarget; desk: ReviewDesk; onClose(): void }) {
  const { setNotice, busy, setBusy, write, load, tellUnknownOutcome } = desk;
  const [scale, setScale] = useState<ShowScale | ''>('');
  const [reason, setReason] = useState('');
  const issues = scaleRaiseIssues(target.current, scale === '' ? null : scale, reason);

  const submit = async () => {
    if (busy || !write) return;
    if (issues.length > 0 || scale === '') {
      setNotice({ tone: 'bad', text: issues[0] ?? '올릴 규모를 골라 주세요' });
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      const { createOpsEventScaleChange } = await ops();
      await createOpsEventScaleChange(target.eventId, scaleChangeBody(target.eventId, scale === 'LARGE' ? 'LARGE' : 'MEDIUM', reason));
      onClose();
      setNotice({ tone: 'ok', text: '규모를 올렸습니다. 동결 달력과 CDN 한도는 서버가 다시 계산합니다.' });
      await load();
    } catch (e) {
      if (await tellUnknownOutcome(e)) return;
      const problem = scaleProblem(e);
      setNotice({ tone: 'bad', text: problem.message });
      if (problem.reload) await load();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Overlay onClose={onClose}>
      <div className="dialog" role="dialog" aria-modal="true" aria-labelledby="sr-raise-t">
        <h2 className="dialog-title" id="sr-raise-t">회차 규모 올리기</h2>
        <p className="t-sm">승인 뒤에는 T-30분 점검 전까지 올리기만 할 수 있습니다. 대형으로 올릴 때 다른 대형 공연과 30분 안이면 서버가 거절합니다.</p>
        <div className="field">
          <label className="label" htmlFor="sr-raise-scale">올릴 규모</label>
          <select className="input" id="sr-raise-scale" value={scale} disabled={busy} onChange={(e) => setScale(e.target.value as ShowScale | '')}>
            <option value="">고르기</option>
            {target.current === 'SMALL' ? <option value="MEDIUM">중형</option> : null}
            <option value="LARGE">대형</option>
          </select>
        </div>
        <div className="field">
          <label className="label" htmlFor="sr-raise-reason">사유 <span className="opt">(필수)</span></label>
          <textarea className="input" id="sr-raise-reason" maxLength={500} value={reason} disabled={busy} onChange={(e) => setReason(e.target.value)} />
        </div>
        <div className="dialog-actions">
          <button className="btn btn-ghost" type="button" onClick={onClose}>닫기</button>
          <button className="btn btn-primary" type="button" disabled={busy || issues.length > 0} onClick={() => void submit()}>
            {busy ? '올리는 중…' : '규모 올리기'}
          </button>
        </div>
      </div>
    </Overlay>
  );
}
