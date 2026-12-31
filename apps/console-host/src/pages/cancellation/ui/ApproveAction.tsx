// SCR-047 확정 단추: 되돌릴 수 없는 환불의 마지막 확인 → admin 재인증 → 확정. 받은 토큰은 그 요청의 머리로 한 번만 쓴다.
import { useState } from 'react';
import { ReauthDialog } from '@/features/admin-reauth/ReauthDialog';
import { kstDateTime } from '@/shared/lib/kst';
import { Overlay } from '@/shared/ui/Overlay';
import { countOf, faultLabel, kindLabel, won } from '../model/labels';
import type { DetailView } from '../model/live';
import type { CancellationDesk } from '../model/use-cancellation-desk';

export interface ApproveActionProps {
  detail: DetailView;
  /** 단추 글 */
  label: string;
  isDisabled: boolean;
  desk: CancellationDesk;
}

export function ApproveAction({ detail, label, isDisabled, desk }: ApproveActionProps) {
  const { setNotice, busy, setBusy, refreshAfter, tellWriteProblem } = desk;
  const [step, setStep] = useState<'confirm' | 'reauth' | null>(null);
  const isPostponed = detail.kind === 'POSTPONE';

  const approve = async (token: string) => {
    setStep(null);
    setBusy('approve');
    setNotice(null);
    try {
      const { createOpsEventCancellationApproval } = await import('@peaket/api-client/endpoints/ops');
      await createOpsEventCancellationApproval(detail.requestId, { headers: { 'X-Reauth-Token': token } });
      await refreshAfter(isPostponed ? '확정했습니다. 팬에게 연기를 알리고 환급 신청을 받습니다.' : '확정했습니다. 일괄 환불 작업을 시작했습니다.');
    } catch (e) {
      await tellWriteProblem(e);
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <button className="btn btn-primary" type="button" onClick={() => setStep('confirm')} disabled={isDisabled || busy !== null}>
        {busy === 'approve' ? '확정 중…' : label}
      </button>
      {step === 'confirm' ? (
        <Overlay onClose={() => setStep(null)}>
          <div className="dialog" role="alertdialog" aria-modal="true" aria-labelledby="cx-approve-t" aria-describedby="cx-approve-d" style={{ maxWidth: 480 }}>
            <h2 className="dialog-title" id="cx-approve-t">
              회차 {kindLabel(detail.kind)}를 확정합니다
            </h2>
            <p className="t-sm" id="cx-approve-d">
              {isPostponed
                ? '확정하면 팬에게 바뀐 일정을 알리고, 신청한 분에게 환급합니다. 실행된 환불은 되돌릴 수 없습니다.'
                : '확정하면 이 회차의 판매를 멈추고 팬에게 알린 뒤 환불을 시작합니다. 실행된 환불은 되돌릴 수 없습니다.'}
            </p>
            <dl className="kv card-flat pad">
              <dt>회차</dt>
              <dd>
                {detail.title ?? '공연 이름 확인 필요'} · {kstDateTime(detail.startsAt)}
              </dd>
              <dt>귀책</dt>
              <dd>{faultLabel(detail.fault)}</dd>
              {detail.dryRun ? (
                <>
                  <dt>대상 주문</dt>
                  <dd>{countOf(detail.dryRun.targetOrders)}</dd>
                  <dt>{isPostponed ? '환급 총액(모두 신청할 때)' : '환급 총액'}</dt>
                  <dd>{won(detail.dryRun.refundTotal)}</dd>
                  {isPostponed ? null : (
                    <>
                      <dt>배상 총액</dt>
                      <dd>{won(detail.dryRun.compensationTotal)}</dd>
                    </>
                  )}
                  {detail.dryRun.walkup ? (
                    <>
                      <dt>매표소 환급</dt>
                      <dd>
                        {countOf(detail.dryRun.walkup.sales)} · {won(detail.dryRun.walkup.refundTotal)}
                      </dd>
                    </>
                  ) : null}
                </>
              ) : null}
            </dl>
            <div className="dialog-actions">
              <button className="btn btn-ghost" type="button" onClick={() => setStep(null)}>
                돌아가기
              </button>
              <button className="btn btn-danger" type="button" onClick={() => setStep('reauth')}>
                다시 인증하고 확정합니다
              </button>
            </div>
          </div>
        </Overlay>
      ) : null}
      <ReauthDialog
        open={step === 'reauth'}
        description={`회차 ${kindLabel(detail.kind)} 확정은 되돌릴 수 없습니다. 비밀번호와 인증 앱의 6자리 코드를 넣고, 이어서 뜨는 패스키 창에서 확인해 주세요.`}
        onClose={() => setStep(null)}
        onDone={(token) => void approve(token)}
      />
    </>
  );
}
