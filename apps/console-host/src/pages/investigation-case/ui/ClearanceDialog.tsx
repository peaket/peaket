// SCR-071 정상 종료 확인(forensic-replay §6.7.4 C2). 되돌릴 수 없고 양도 잠금을 모두 풀므로 확인 창을 거친다.
import { useId, useState, type FormEvent } from 'react';
import type { FraudCaseClearanceCreate } from '@peaket/api-client/model';
import { toast } from '@peaket/ds/Toast';
import { Overlay } from '@/shared/ui/Overlay';
import { clearanceBody, validateClearance, type CaseDetail } from '../model/investigation-case';
import { investigations, type CaseDesk } from '../model/use-case-desk';

export interface ClearanceDialogProps {
  detail: CaseDetail;
  desk: CaseDesk;
  onClose(): void;
}

type OutcomeLabel = 'HUMAN' | 'NONE';
const OUTCOMES: readonly { value: OutcomeLabel; label: string; hint: string }[] = [
  { value: 'HUMAN', label: '사람', hint: '사람이 정상으로 산 표라고 판단했습니다. 다음 회차 판정 규칙의 정답으로 씁니다' },
  { value: 'NONE', label: '판단 못 함', hint: '근거가 모자라 사람인지 자동화인지 정하지 못했습니다. 정답으로 쓰지 않습니다' },
];

export function ClearanceDialog({ detail, desk, onClose }: ClearanceDialogProps) {
  const id = useId();
  const [outcomeLabel, setOutcomeLabel] = useState<OutcomeLabel>('HUMAN');
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const issue = validateClearance({ reason });
    if (issue) return setError(issue);
    setError('');
    const body = clearanceBody({ reason, outcomeLabel }) as unknown as FraudCaseClearanceCreate;
    const result = await desk.run(async (send) => {
      const { createOpsFraudCaseClearance } = await investigations();
      return send(['clearance', detail.version, body], (key) => createOpsFraudCaseClearance(detail.caseId, body, { headers: { 'If-Match': `"${detail.version}"`, 'Idempotency-Key': key } }));
    });
    if (!result.isDone) return setError(result.message);
    onClose();
    toast.success('정상 종료했습니다. 양도 잠금을 모두 풀었습니다');
    await desk.reload.detail();
  };

  return (
    <Overlay onClose={() => (desk.isBusy ? undefined : onClose())}>
      <form className="dialog" role="dialog" aria-modal="true" aria-labelledby={`${id}-t`} aria-describedby={`${id}-d`} style={{ maxWidth: 480 }} onSubmit={(e) => void submit(e)}>
        <h2 className="dialog-title" id={`${id}-t`}>정상 종료</h2>
        <p className="t-sm" id={`${id}-d`}>근거가 없다고 판단해 사건을 닫습니다. 걸려 있는 양도 잠금을 모두 풀고, 다시 열 수 없습니다.</p>
        <fieldset className="col plain-fieldset" style={{ gap: 8 }}>
          <legend className="label">정답 라벨</legend>
          {OUTCOMES.map((o) => (
            <label key={o.value} className="check-row t-sm">
              <input className="rd" type="radio" name={`${id}-o`} checked={outcomeLabel === o.value} onChange={() => setOutcomeLabel(o.value)} />
              <span className="col" style={{ gap: 2 }}>{o.label}<span className="hint">{o.hint}</span></span>
            </label>
          ))}
        </fieldset>
        <label className="field">
          <span className="label">닫는 까닭(필수)</span>
          <textarea className="textarea" maxLength={2000} value={reason} onChange={(e) => setReason(e.target.value)} />
        </label>
        {error ? <p className="error-msg" role="alert">{error}</p> : null}
        <div className="dialog-actions">
          <button className="btn btn-outline" type="button" disabled={desk.isBusy} onClick={onClose}>닫지 않고 돌아가기</button>
          <button className="btn btn-primary" type="submit" disabled={desk.isBusy}>{desk.isBusy ? '보내는 중…' : '사건을 정상 종료합니다'}</button>
        </div>
      </form>
    </Overlay>
  );
}
