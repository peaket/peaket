// SCR-048 추가 오픈 취소(ADR-0707). 총괄 책임자가 사유를 적고 다시 인증한 뒤 보낸다.
import { useState, type FormEvent } from 'react';
import { ReauthDialog } from '@/features/admin-reauth/ReauthDialog';
import { kstDateTime } from '@/shared/lib/kst';
import { Overlay } from '@/shared/ui/Overlay';
import { extraOpenCancelProblem } from '../model/extra-open';
import { ops, type ReviewDesk } from '../model/use-review-desk';

export interface CancelExtraOpenDialogProps {
  eventId: string;
  /** 취소할 추가 오픈 시각 */
  opensAt: string;
  desk: ReviewDesk;
  onClose(): void;
}

export function CancelExtraOpenDialog({ eventId, opensAt, desk, onClose }: CancelExtraOpenDialogProps) {
  const { setNotice, busy, setBusy, write, load, unheardTextOf } = desk;
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [isReauthOpen, setReauthOpen] = useState(false);
  const isReady = reason.trim() !== '';

  const send = async (reauthToken: string) => {
    setReauthOpen(false);
    if (busy || !write) return;
    setBusy(true);
    setNotice(null);
    setProblem(null);
    try {
      const { createOpsEventExtraOpenCancellation } = await ops();
      await createOpsEventExtraOpenCancellation(eventId, { reason: reason.trim() }, { headers: { 'X-Reauth-Token': reauthToken } });
      onClose();
      setNotice({ tone: 'ok', text: `${kstDateTime(opensAt)} 추가 오픈을 취소했습니다. 파트너에게 알렸습니다. 빼 둔 좌석의 풀 시각은 파트너가 지워야 합니다.` });
      await load();
    } catch (e) {
      const failure = extraOpenCancelProblem(e);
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
          aria-labelledby="sr-extra-t"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            if (isReady) setReauthOpen(true);
          }}
        >
          <h2 className="dialog-title" id="sr-extra-t">
            추가 오픈 취소
          </h2>
          <p className="t-sm">
            파트너가 정한 {kstDateTime(opensAt)} 추가 오픈을 취소합니다. 새 입장이 멈춰 있으면 바로 다시 들어갑니다. 빼 둔 좌석은 파트너가 풀 시각을 지우지 않으면 그 시각에 저절로 풀립니다. 파트너에게 꼭 확인하세요.
          </p>
          <div className="field">
            <label className="label" htmlFor="sr-extra-reason">
              사유 <span className="opt">(필수, 파트너에게도 보입니다)</span>
            </label>
            <textarea
              className="textarea"
              id="sr-extra-reason"
              maxLength={500}
              value={reason}
              disabled={busy}
              onChange={(e) => {
                setReason(e.target.value);
                setProblem(null);
              }}
            />
          </div>
          {problem ? (
            <p className="error-msg" role="alert">
              {problem}
            </p>
          ) : null}
          <div className="dialog-actions">
            <button className="btn btn-ghost" type="button" onClick={onClose} disabled={busy}>
              닫기
            </button>
            <button className="btn btn-danger" type="submit" disabled={busy || !isReady}>
              {busy ? '취소하는 중…' : '다시 인증하고 취소하기'}
            </button>
          </div>
        </form>
      </Overlay>
      <ReauthDialog
        open={isReauthOpen}
        act="OPS_COMMAND"
        title="추가 오픈을 취소하기 전에 다시 인증합니다"
        description="비밀번호와 인증 앱 코드로 다시 인증하고, 등록한 패스키로 한 번 더 확인합니다."
        onDone={(token) => void send(token)}
        onClose={() => setReauthOpen(false)}
      />
    </>
  );
}
