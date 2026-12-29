// 입장 일시정지(명령 2)를 10분 더 멈출지, 지금 풀지 정하는 창(d5 §7.3, ADR-0062). 끝나기 1분 전에 저절로 뜨거나 상세에서 연다.
// 아무것도 하지 않으면 만료 시각에 입장이 자동으로 다시 시작된다.
import { useState, type FormEvent } from 'react';
import { EventName } from '@/features/event-picker';
import { copyLink } from '@/shared/lib/clipboard';
import { kstExact } from '@/shared/lib/kst';
import { Overlay } from '@/shared/ui/Overlay';

export interface PauseDialogProps {
  /** 멈춘 회차. 지켜보는 회차가 아닐 수 있어 이름을 보인다 */
  eventId: string | null;
  endsAtMs: number;
  /** 1분도 남지 않아 저절로 뜬 창인가 */
  isExpiring: boolean;
  /** 휴대폰은 알림만 받고 연장·재개는 하지 못한다(d5 §3.9) */
  isPhone: boolean;
  busy: boolean;
  onExtend(reason: string): void;
  onResume(reason: string): void;
  onClose(): void;
}

export function PauseDialog({ eventId, endsAtMs, isExpiring, isPhone, busy, onExtend, onResume, onClose }: PauseDialogProps) {
  const [reason, setReason] = useState('');
  const isReady = reason.trim() !== '' && !busy;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (isReady) onExtend(reason);
  };
  return (
    <Overlay onClose={busy ? undefined : onClose}>
      <form className="dialog" role="alertdialog" aria-modal="true" aria-labelledby="pause-h" aria-describedby={eventId ? 'pause-target pause-d' : 'pause-d'} style={{ maxWidth: 520 }} onSubmit={submit}>
        <h2 className="dialog-title" id="pause-h">
          {isExpiring ? '대기열 들여보내기 멈춤이 1분 뒤 끝납니다' : '대기열 들여보내기 멈춤을 10분 연장합니다'}
        </h2>
        {eventId ? (
          <p className="t-sm fw-b" id="pause-target">
            <EventName eventId={eventId} />
          </p>
        ) : null}
        <p className="t-sm" id="pause-d">
          연장하지 않으면 {kstExact(new Date(endsAtMs).toISOString())}에 이 회차의 입장이 자동으로 다시 시작됩니다. 계속 멈춰야 하면 사유를 적고 10분 연장합니다.
        </p>
        {isPhone ? (
          <>
            <p className="t-sm">연장과 재개는 태블릿이나 데스크톱에서 합니다</p>
            <div className="dialog-actions">
              <button className="btn btn-outline" type="button" onClick={copyLink}>
                링크 복사
              </button>
              <button className="btn btn-ghost" type="button" onClick={onClose}>
                닫기
              </button>
            </div>
          </>
        ) : (
          <>
            <label className="field" htmlFor="pause-reason">
              <span className="label">연장 사유 (필수)</span>
              <textarea id="pause-reason" className="textarea" rows={2} maxLength={2000} value={reason} onChange={(e) => setReason(e.currentTarget.value)} autoFocus />
            </label>
            <div className="dialog-actions">
              <button className="btn btn-ghost" type="button" disabled={busy} onClick={onClose}>
                예정대로 자동 재개
              </button>
              <button className="btn btn-outline" type="button" disabled={busy} onClick={() => onResume(reason.trim() || '연장하지 않고 지금 입장을 다시 시작합니다')}>
                지금 입장 재개하기
              </button>
              <button className="btn btn-primary" type="submit" disabled={!isReady}>
                {busy ? '보내는 중…' : '10분 더 멈추기'}
              </button>
            </div>
          </>
        )}
      </form>
    </Overlay>
  );
}
