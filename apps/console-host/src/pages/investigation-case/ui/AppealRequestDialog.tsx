// SCR-071 소명 요청 확인 대화상자(d5 §7.19). 보내면 표 양도가 바로 잠기고 고객에게 알리므로, 보내기 전에 대상과 결과를 보인다.
import { useId, useState, type FormEvent } from 'react';
import type { FraudAppealRequestCreate } from '@peaket/api-client/model';
import { toast } from '@peaket/ds/Toast';
import { HOLDER_NOTICE, REASON_LABEL, appealDueLeavesCancel, formatKst } from '@/entities/fraud-case';
import { kstDateTime } from '@/shared/lib/kst';
import { fromKstInput, toKstInput } from '@/shared/lib/kst-input';
import { Overlay } from '@/shared/ui/Overlay';
import { appealDefaults, appealTargets, validateAppealRequest, type CaseDetail } from '../model/investigation-case';
import { investigations, type CaseDesk } from '../model/use-case-desk';

export interface AppealRequestDialogProps {
  detail: CaseDetail;
  desk: CaseDesk;
  onClose(): void;
}

const SIX_HOURS = 6 * 3_600_000;
const toggled = (xs: readonly string[], x: string, isOn: boolean) => (isOn ? [...xs, x] : xs.filter((v) => v !== x));

export function AppealRequestDialog({ detail, desk, onClose }: AppealRequestDialogProps) {
  const id = useId();
  const [defaults] = useState(() => appealDefaults(detail, Date.now()));
  const [accountIds, setAccountIds] = useState<readonly string[]>(defaults.accountIds);
  const [reasonCategories, setReasonCategories] = useState<readonly string[]>(defaults.reasonCategories);
  const [due, setDue] = useState(() => toKstInput(defaults.dueAt));
  const [error, setError] = useState('');

  const targets = appealTargets(detail);
  const ticketCount = targets.filter((m) => accountIds.includes(m.accountId)).reduce((n, m) => n + m.ticketCount, 0);
  const dueAt = fromKstInput(due) ?? '';
  const isCancelLost = dueAt !== '' && detail.cancelDeadlineAt !== '' && !appealDueLeavesCancel(dueAt, detail.cancelDeadlineAt);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const issue = validateAppealRequest(detail, { accountIds, reasonCategories, dueAt }, Date.now());
    if (issue) return setError(issue);
    setError('');
    const body = { accountIds: [...accountIds], reasonCategories: [...reasonCategories], dueAt } as FraudAppealRequestCreate;
    const result = await desk.run(async (send) => {
      const { createOpsFraudCaseAppealRequest } = await investigations();
      return (await send(['appeal-request', body], (key) => createOpsFraudCaseAppealRequest(detail.caseId, body, { headers: { 'Idempotency-Key': key } }))).data;
    });
    if (!result.isDone) return setError(result.message);
    onClose();
    const { lockedTicketCount, withdrawnOfferCount, notifiedHolderCount } = result.value;
    toast.success(
      [`소명을 요청하고 표 ${lockedTicketCount ?? 0}장의 양도를 잠갔습니다`, withdrawnOfferCount ? `진행 중인 양도 요청 ${withdrawnOfferCount}건을 철회했습니다` : '', notifiedHolderCount ? `표를 받은 분 ${notifiedHolderCount}명에게도 알렸습니다` : ''].filter(Boolean).join(' · '),
    );
    await desk.reload.detail();
  };

  return (
    <Overlay onClose={() => (desk.isBusy ? undefined : onClose())}>
      <form className="dialog fraud-dialog" role="dialog" aria-modal="true" aria-labelledby={`${id}-t`} aria-describedby={`${id}-d`} onSubmit={(e) => void submit(e)}>
        <h2 className="dialog-title" id={`${id}-t`}>소명 요청 보내기</h2>
        <p className="t-sm" id={`${id}-d`}>
          계정 {accountIds.length}개에 소명을 요청합니다. 표 {ticketCount}장의 양도가 바로 잠기고, 늦어도 14일 뒤 {kstDateTime(defaults.lockExpiresAt)}에 풀립니다. 진행 중인 양도 요청은 시스템이 철회합니다.
        </p>
        <fieldset className="col plain-fieldset" style={{ gap: 4 }}>
          <legend className="label">보낼 계정</legend>
          <label className="check-row t-sm">
            <input className="cb" type="checkbox" checked={accountIds.length === targets.length} onChange={(e) => setAccountIds(e.target.checked ? targets.map((m) => m.accountId) : [])} />
            모두 고르기
          </label>
          <div className="fraud-pick-list">
            {targets.map((m) => (
              <label key={m.accountId} className="check-row t-sm">
                <input className="cb" type="checkbox" checked={accountIds.includes(m.accountId)} onChange={(e) => setAccountIds(toggled(accountIds, m.accountId, e.target.checked))} />
                {m.label} · 표 {m.ticketCount}장
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset className="col plain-fieldset" style={{ gap: 4 }}>
          <legend className="label">사유 범주(하나 이상, 고객에게 보입니다)</legend>
          {Object.entries(REASON_LABEL).map(([value, label]) => (
            <label key={value} className="check-row t-sm">
              <input className="cb" type="checkbox" checked={reasonCategories.includes(value)} onChange={(e) => setReasonCategories(toggled(reasonCategories, value, e.target.checked))} />
              {label}
            </label>
          ))}
        </fieldset>
        <div className="field">
          <label className="label" htmlFor={`${id}-due`}>소명 기한(KST)</label>
          <input className="input" id={`${id}-due`} type="datetime-local" aria-describedby={`${id}-dh`} value={due} onChange={(e) => setDue(e.target.value)} />
          <span className="hint" id={`${id}-dh`}>지금부터 24시간 이상이고 입장 시작 전이어야 합니다</span>
        </div>
        {isCancelLost ? (
          <p className="banner banner-warning" role="note">
            기한이 취소 마감 6시간 전({formatKst(new Date(Date.parse(detail.cancelDeadlineAt) - SIX_HOURS).toISOString())} KST)보다 늦어, 이 사건은 표 취소를 고를 수 없고 이용 제한만 남을 수 있습니다
          </p>
        ) : null}
        <p className="t-xs muted">{HOLDER_NOTICE}</p>
        {error ? <p className="error-msg" role="alert">{error}</p> : null}
        <div className="dialog-actions">
          <button className="btn btn-outline" type="button" disabled={desk.isBusy} onClick={onClose}>보내지 않고 닫기</button>
          <button className="btn btn-primary" type="submit" disabled={desk.isBusy}>{desk.isBusy ? '보내는 중…' : `${accountIds.length}계정에 소명 요청을 보내고 양도를 잠급니다`}</button>
        </div>
      </form>
    </Overlay>
  );
}
