// SCR-047 최종 반려(ADR-0719 결정 7): 판정한 요청을 총괄 책임자가 끝낸다. 사유 → admin 재인증 → 반려. 다시 판정하게 돌려보내는 반려는 RejectDialog다.
import { useState, type FormEvent } from 'react';
import { ReauthDialog } from '@/features/admin-reauth/ReauthDialog';
import { Overlay } from '@/shared/ui/Overlay';
import { kindLabel } from '../model/labels';
import type { DetailView } from '../model/live';
import type { CancellationDesk } from '../model/use-cancellation-desk';

/** 사유의 상한(openapi createOpsEventCancellationFinalRejection) */
const REASON_MAX = 1000;

export function FinalRejectAction({ detail, desk }: { detail: DetailView; desk: CancellationDesk }) {
  const { setNotice, busy, setBusy, refreshAfter, tellWriteProblem } = desk;
  const [step, setStep] = useState<'reason' | 'reauth' | null>(null);
  // 보내지 못했으면 다시 열었을 때 쓰던 사유가 남아 있다
  const [reason, setReason] = useState('');
  const [isMissing, setMissing] = useState(false);

  const askReauth = (e: FormEvent) => {
    e.preventDefault();
    const isBlank = reason.trim() === '';
    setMissing(isBlank);
    if (!isBlank) setStep('reauth');
  };
  const reject = async (token: string) => {
    setStep(null);
    setBusy('final-reject');
    setNotice(null);
    try {
      const { createOpsEventCancellationFinalRejection } = await import('@peaket/api-client/endpoints/ops');
      await createOpsEventCancellationFinalRejection(detail.requestId, { reason: reason.trim() }, { headers: { 'X-Reauth-Token': token } });
      await refreshAfter('요청을 최종 반려했습니다. 기획사에 사유를 알립니다.');
    } catch (e) {
      await tellWriteProblem(e);
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <div className="row between wrap" style={{ gap: 8 }}>
        <p className="hint">{kindLabel(detail.kind)}하지 않기로 했으면 요청을 여기서 끝냅니다.</p>
        <button className="btn btn-outline" type="button" onClick={() => setStep('reason')} disabled={busy !== null}>
          {busy === 'final-reject' ? '반려하는 중…' : '최종 반려'}
        </button>
      </div>
      {step === 'reason' ? (
        <Overlay onClose={() => setStep(null)}>
          <form className="dialog" role="dialog" aria-modal="true" aria-labelledby="cx-final-t" aria-describedby="cx-final-d" onSubmit={askReauth} noValidate>
            <h2 className="dialog-title" id="cx-final-t">
              회차 {kindLabel(detail.kind)} 요청을 최종 반려합니다
            </h2>
            <ul className="col t-sm" id="cx-final-d" style={{ gap: 4 }}>
              <li>다시 판정하지 않고 요청이 끝납니다. 필요하면 새로 요청해야 합니다.</li>
              {detail.kind === 'CANCEL' ? <li>요청 때문에 미뤄 둔 환급이 다시 나갑니다.</li> : null}
              <li>판매를 멈춰 두었다면 저절로 다시 열리지 않습니다. 운영 명령의 판매 재개로 엽니다.</li>
            </ul>
            <label className="field">
              <span className="label">반려 사유 (필수, 기획사에 보입니다)</span>
              <textarea className="textarea" rows={3} value={reason} maxLength={REASON_MAX} onChange={(e) => setReason(e.target.value)} />
            </label>
            {isMissing ? (
              <p className="error-msg" role="alert">
                반려 사유를 적어 주세요
              </p>
            ) : null}
            <div className="dialog-actions">
              <button className="btn btn-ghost" type="button" onClick={() => setStep(null)}>
                돌아가기
              </button>
              <button className="btn btn-danger" type="submit">
                다시 인증하고 최종 반려합니다
              </button>
            </div>
          </form>
        </Overlay>
      ) : null}
      <ReauthDialog
        open={step === 'reauth'}
        description="최종 반려한 요청은 다시 열 수 없습니다. 비밀번호와 인증 앱의 6자리 코드를 넣고, 이어서 뜨는 패스키 창에서 확인해 주세요."
        onClose={() => setStep(null)}
        onDone={(token) => void reject(token)}
      />
    </>
  );
}
