// SCR-071 증거 묶음의 보존(forensic-replay §6.7.6): 보존 이유 바꾸기, 보존 끝 요청, 요청하지 않은 commander의 확인.
// 확인하면 30일 뒤 파기되므로 재인증(act APPROVAL)을 거친다.
import { useState, type FormEvent } from 'react';
import type { EvidenceBundleSummary, EvidenceHoldChangeCreate } from '@peaket/api-client/model';
import { toast } from '@peaket/ds/Toast';
import { ReauthDialog } from '@/features/admin-reauth/ReauthDialog';
import { StaffName } from '@/features/staff-name';
import { useOpsSession } from '@/shared/api/session-query';
import { kstDate, kstDateTime } from '@/shared/lib/kst';
import { holdReasonText } from '../model/evidence-labels';
import { holdChangeBody, holdChangeIssue, holdEndIssue, holdEndRequestBody } from '../model/investigation-case';
import { investigations, type CaseDesk } from '../model/use-case-desk';

export interface BundleHoldPanelProps {
  bundle: EvidenceBundleSummary;
  desk: CaseDesk;
  isPhone: boolean;
}

export function BundleHoldPanel({ bundle, desk, isPhone }: BundleHoldPanelProps) {
  if (bundle.holdEndedAt) return null;
  if (bundle.holdEndRequest) return <HoldEndConfirmation bundle={bundle} request={bundle.holdEndRequest} desk={desk} isPhone={isPhone} />;
  if (isPhone) return null;
  return <HoldForm bundle={bundle} desk={desk} />;
}

type HoldEndRequest = NonNullable<EvidenceBundleSummary['holdEndRequest']>;

function HoldEndConfirmation({ bundle, request, desk, isPhone }: BundleHoldPanelProps & { request: HoldEndRequest }) {
  const { result } = useOpsSession();
  const me = result?.kind === 'session' ? result.session : null;
  const [isReauthOpen, setReauthOpen] = useState(false);
  const [error, setError] = useState('');
  const isMine = me?.adminAccountId === request.requestedBy;
  const canConfirm = me?.role === 'commander' && !isMine && !isPhone;

  const confirm = async (token: string) => {
    setReauthOpen(false);
    setError('');
    const bundleId = bundle.bundleId ?? '';
    const answer = await desk.run(async (send) => {
      const { createOpsEvidenceBundleHoldEndConfirmation } = await investigations();
      return (await send(['hold-end-confirm', bundleId], (key) => createOpsEvidenceBundleHoldEndConfirmation(bundleId, { headers: { 'Idempotency-Key': key, 'X-Reauth-Token': token } }))).data;
    });
    if (!answer.isDone) return setError(answer.message);
    toast.success(`보존 끝을 확인했습니다. ${kstDate(answer.value.disposeAfter)} 뒤에 파기됩니다`);
    await desk.reload.bundles();
  };

  return (
    <div className="banner banner-warning" role="note">
      <div className="banner-body col" style={{ gap: 6 }}>
        <span className="banner-title">보존 끝 확인을 기다립니다</span>
        <span className="t-sm fraud-prose">근거: {request.basis}</span>
        <span className="t-xs"><StaffName accountId={request.requestedBy} /> · {kstDateTime(request.requestedAt)} 요청</span>
        {canConfirm ? (
          <button className="btn btn-primary btn-sm" type="button" disabled={desk.isBusy} style={{ alignSelf: 'flex-start' }} onClick={() => setReauthOpen(true)}>보존 끝 확인</button>
        ) : (
          <span className="t-xs">{isMine ? '요청한 분은 확인할 수 없습니다. 다른 commander가 확인합니다' : '요청하지 않은 commander가 확인해야 끝납니다'}</span>
        )}
        {error ? <span className="error-msg" role="alert">{error}</span> : null}
      </div>
      <ReauthDialog
        open={isReauthOpen}
        title="보존 끝을 확인합니다"
        description="확인하면 보존이 끝나고 30일 뒤에 증거 묶음을 파기합니다. 파기는 되돌릴 수 없습니다. 비밀번호와 인증 앱의 6자리 코드를 넣고, 이어서 뜨는 패스키 창에서 확인해 주세요."
        onDone={(token) => void confirm(token)}
        onClose={() => setReauthOpen(false)}
      />
    </div>
  );
}

type HoldReason = 'DISPUTE' | 'INVESTIGATION';

/** 이의 기간이면 분쟁·수사로 한 번 바꾸고, 분쟁·수사면 끝을 요청한다 */
function HoldForm({ bundle, desk }: Omit<BundleHoldPanelProps, 'isPhone'>) {
  const [basis, setBasis] = useState('');
  const [holdReason, setHoldReason] = useState<HoldReason>('DISPUTE');
  const [error, setError] = useState('');
  const bundleId = bundle.bundleId ?? '';
  const isObjection = bundle.holdReason === 'OBJECTION';
  const current = { holdReason: bundle.holdReason ?? '', status: bundle.status ?? '', holdEndRequest: null };

  const changeReason = () =>
    desk.run(async (send) => {
      const { createOpsEvidenceBundleHoldChange } = await investigations();
      const body = holdChangeBody(holdReason, basis) as unknown as EvidenceHoldChangeCreate;
      return send(['hold-change', bundleId, body], (key) => createOpsEvidenceBundleHoldChange(bundleId, body, { headers: { 'Idempotency-Key': key } }));
    });
  const requestEnd = () =>
    desk.run(async (send) => {
      const { createOpsEvidenceBundleHoldEndRequest } = await investigations();
      const body = holdEndRequestBody(basis) as unknown as { basis: string };
      return send(['hold-end', bundleId, body], (key) => createOpsEvidenceBundleHoldEndRequest(bundleId, body, { headers: { 'Idempotency-Key': key } }));
    });

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const issue = isObjection ? holdChangeIssue(current, holdReason, basis) : holdEndIssue(current, basis);
    if (issue) return setError(issue);
    setError('');
    const result = isObjection ? await changeReason() : await requestEnd();
    if (!result.isDone) return setError(result.message);
    setBasis('');
    toast.success(isObjection ? '보존 이유를 바꿨습니다' : '보존 끝을 요청했습니다. 다른 commander가 확인해야 끝납니다');
    await desk.reload.bundles();
  };

  return (
    <details>
      <summary className="t-sm fraud-summary">{isObjection ? '보존 이유 바꾸기' : '보존 끝 요청'}</summary>
      <form className="col" style={{ gap: 8, marginTop: 8 }} aria-label={isObjection ? '보존 이유 바꾸기' : '보존 끝 요청'} onSubmit={(e) => void submit(e)}>
        {isObjection ? (
          <label className="field">
            <span className="label">바꿀 보존 이유(한 번만 바꿀 수 있습니다)</span>
            <select className="input input-sm" value={holdReason} onChange={(e) => setHoldReason(e.target.value as HoldReason)}>
              {(['DISPUTE', 'INVESTIGATION'] as const).map((r) => <option key={r} value={r}>{holdReasonText(r)}</option>)}
            </select>
          </label>
        ) : null}
        <label className="field">
          <span className="label">{isObjection ? '바꾸는 근거(필수)' : `보존이 끝난 근거(필수) · 지금 보존 이유 ${holdReasonText(bundle.holdReason)}`}</span>
          <input className="input input-sm" maxLength={500} placeholder={isObjection ? '예: 소장 접수 번호' : '예: 판결 확정 문서 번호'} value={basis} onChange={(e) => setBasis(e.target.value)} />
          <span className="hint">5~500자. 문서 번호를 적고 개인정보는 적지 마세요</span>
        </label>
        {error ? <p className="error-msg" role="alert">{error}</p> : null}
        <button className="btn btn-outline btn-sm" type="submit" disabled={desk.isBusy} style={{ alignSelf: 'flex-start' }}>{isObjection ? '보존 이유 바꾸기' : '보존 끝 요청'}</button>
      </form>
    </details>
  );
}
