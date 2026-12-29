// SCR-048 승인 뒤 회차 규모 올리기(ADR-0078, LCH-090). 다른 대형 공연과 30분 안이면 commander만 다시 인증하고 간격 예외로 올린다.
import { useState, type FormEvent } from 'react';
import { ReauthDialog } from '@/features/admin-reauth/ReauthDialog';
import { useChosenRole } from '@/features/preview-host';
import { failureOf } from '@/shared/api/ops-read';
import { Overlay } from '@/shared/ui/Overlay';
import { eventTimesText } from '../model/labels';
import { scaleChangeBody, scaleLabel, scaleProblem, scaleRaiseIssues, type SaleReviewEvent, type ShowScale } from '../model/sale-review';
import { ops, type ReviewDesk } from '../model/use-review-desk';

export interface RaiseTarget {
  event: SaleReviewEvent;
  current: ShowScale;
}

export function RaiseScaleDialog({ target: { event, current }, desk, onClose }: { target: RaiseTarget; desk: ReviewDesk; onClose(): void }) {
  const { setNotice, busy, setBusy, write, load, unheardTextOf } = desk;
  // 역할을 모르면 막지 않고 서버에 맡긴다
  const canExcept = (useChosenRole() ?? 'commander') === 'commander';
  const [scale, setScale] = useState<ShowScale | ''>('');
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  /** 간격이 겹친다는 답을 들었는가. 고른 규모를 바꾸면 다시 묻는다 */
  const [isConflicted, setConflicted] = useState(false);
  const [isReauthOpen, setReauthOpen] = useState(false);
  const issues = scaleRaiseIssues(current, scale === '' ? null : scale, reason);

  const submit = async (reauthToken?: string) => {
    if (busy || !write || scale === '' || scale === 'SMALL') return;
    setReauthOpen(false);
    setBusy(true);
    setNotice(null);
    setProblem(null);
    try {
      const { createOpsEventScaleChange } = await ops();
      const isException = reauthToken !== undefined;
      await createOpsEventScaleChange(event.eventId, scaleChangeBody(event.eventId, scale, reason, isException), isException ? { headers: { 'X-Reauth-Token': reauthToken } } : undefined);
      onClose();
      setNotice({ tone: 'ok', text: `규모를 ${scaleLabel(scale)}으로 올렸습니다. 변경 동결 창은 10분 안에 다시 계산됩니다.` });
      await load();
    } catch (e) {
      const { status, type } = failureOf(e);
      setConflicted(status === 409 && type === 'open-interval-conflict');
      const failure = scaleProblem(e);
      setProblem((await unheardTextOf(e)) ?? failure.message);
      if (failure.reload) await load();
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Overlay onClose={busy ? () => undefined : onClose}>
        <form
          className="dialog"
          role="dialog"
          aria-modal="true"
          aria-labelledby="sr-raise-t"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            if (issues.length > 0) return;
            if (isConflicted && canExcept) setReauthOpen(true);
            else void submit();
          }}
        >
          <h2 className="dialog-title" id="sr-raise-t">회차 규모 올리기</h2>
          <p className="t-sm">
            {eventTimesText(event)} · 지금 {scaleLabel(current)}. 승인 뒤에는 올리기만 할 수 있고, T-30분 점검이 시작되면 바꿀 수 없습니다.
          </p>
          <div className="field">
            <label className="label" htmlFor="sr-raise-scale">올릴 규모</label>
            <select
              className="input"
              id="sr-raise-scale"
              value={scale}
              disabled={busy}
              onChange={(e) => {
                setScale(e.target.value as ShowScale | '');
                setConflicted(false);
                setProblem(null);
              }}
            >
              <option value="">고르기</option>
              {current === 'SMALL' ? <option value="MEDIUM">중형</option> : null}
              <option value="LARGE">대형</option>
            </select>
          </div>
          <div className="field">
            <label className="label" htmlFor="sr-raise-reason">사유 <span className="opt">(필수)</span></label>
            <textarea className="textarea" id="sr-raise-reason" maxLength={500} value={reason} disabled={busy} onChange={(e) => setReason(e.target.value)} />
          </div>
          {problem ? <p className="error-msg" role="alert">{problem}</p> : null}
          {isConflicted && canExcept ? <p className="hint">두 공연의 오픈이 몰려도 된다고 판단하면 간격 예외로 올릴 수 있습니다. 사유와 함께 감사 기록에 남습니다.</p> : null}
          <div className="dialog-actions">
            <button className="btn btn-ghost" type="button" onClick={onClose} disabled={busy}>닫기</button>
            <button className={isConflicted ? 'btn btn-danger' : 'btn btn-primary'} type="submit" disabled={busy || issues.length > 0 || (isConflicted && !canExcept)}>
              {busy ? '올리는 중…' : isConflicted && canExcept ? '간격 예외로 올리기' : '규모 올리기'}
            </button>
          </div>
        </form>
      </Overlay>
      <ReauthDialog
        open={isReauthOpen}
        act="OPS_COMMAND"
        title="간격 예외로 올리기 전에 다시 인증합니다"
        description="다른 대형 공연과 오픈이 30분 안에 겹칩니다. 비밀번호와 인증 앱 코드로 다시 인증하고, 등록한 패스키로 한 번 더 확인합니다."
        onDone={(token) => void submit(token)}
        onClose={() => setReauthOpen(false)}
      />
    </>
  );
}
