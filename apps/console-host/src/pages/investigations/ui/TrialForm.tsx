// SCR-070 ⑥ 바꿀 값과 사유. 비운 칸은 지금 값 그대로다.
import { useId, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { FraudRuleTrialCreate } from '@peaket/api-client/model';
import { toast } from '@peaket/ds/Toast';
import { ruleTrialsChanged } from '../model/rule-trial-queries';
import { REASON_MAX, checkTrial, rangeText, thresholdHint, thresholdLabel, withUnit, type Threshold, type TrialDraft, type TrialRules } from '../model/rule-trials';
import { investigations, type InvestigationDesk } from '../model/use-investigation-desk';

export interface TrialFormProps {
  eventId: string;
  rules: TrialRules;
  desk: InvestigationDesk;
  onStarted(): void;
}

export function TrialForm({ eventId, rules, desk, onStarted }: TrialFormProps) {
  const id = useId();
  const client = useQueryClient();
  const [draft, setDraft] = useState<TrialDraft>({});
  const [reason, setReason] = useState('');
  const [problems, setProblems] = useState<Readonly<Record<string, string>>>({});

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const checked = checkTrial(rules, draft, reason);
    setProblems(checked.problems);
    if (Object.keys(checked.problems).length > 0) return;
    const body: FraudRuleTrialCreate = { thresholds: checked.thresholds, reason: reason.trim() };
    const result = await desk.run(async (send) => {
      const { createOpsEventFraudRuleTrial } = await investigations();
      return send(['rule-trial', eventId, body], (key) => createOpsEventFraudRuleTrial(eventId, body, { headers: { 'Idempotency-Key': key } }));
    });
    await ruleTrialsChanged(client);
    if (!result.isDone) return setProblems({ form: result.message });
    toast.success('지난 기록에 돌리고 있습니다. 끝나면 지난 시험에 나옵니다');
    setDraft({});
    setReason('');
    onStarted();
  };

  return (
    <form className="col" style={{ gap: 12 }} onSubmit={(e) => void submit(e)} noValidate>
      <div className="table-wrap table-scroll">
        <table className="table" style={{ minWidth: 560 }}>
          <caption className="sr-only">바꿀 수 있는 기준값</caption>
          <thead>
            <tr>
              <th scope="col">기준값</th>
              <th scope="col">지금 값</th>
              <th scope="col">바꿀 값</th>
              <th scope="col">범위</th>
            </tr>
          </thead>
          <tbody>
            {rules.thresholds.map((t) => (
              <ThresholdRow key={t.name} threshold={t} value={draft[t.name] ?? ''} problem={problems[t.name]} onChange={(text) => setDraft((d) => ({ ...d, [t.name]: text }))} />
            ))}
          </tbody>
        </table>
      </div>
      <label className="field" htmlFor={`${id}-why`}>
        <span className="label">돌리는 까닭(필수)</span>
        <textarea className="textarea" id={`${id}-why`} maxLength={REASON_MAX} value={reason} aria-invalid={problems.reason ? true : undefined} placeholder="예: 함께 예매한 가족이 자주 걸려 결제 수단 기준을 올려 본다" onChange={(e) => setReason(e.target.value)} />
        <span className="hint">개인정보를 적지 마세요. 관제 감사 기록에 남습니다</span>
        {problems.reason ? <span className="error-msg" role="alert">{problems.reason}</span> : null}
      </label>
      {problems.form ? <p className="error-msg" role="alert">{problems.form}</p> : null}
      <div className="row wrap" style={{ gap: 12, alignItems: 'center' }}>
        <button className="btn btn-primary" type="submit" disabled={desk.isBusy}>{desk.isBusy ? '보내는 중…' : '지난 기록에 돌려 보기'}</button>
        <span className="t-xs muted">오늘 {rules.remainingToday}번 더 돌릴 수 있습니다</span>
      </div>
    </form>
  );
}

interface ThresholdRowProps {
  threshold: Threshold;
  value: string;
  problem: string | undefined;
  onChange(text: string): void;
}

function ThresholdRow({ threshold, value, problem, onChange }: ThresholdRowProps) {
  const id = useId();
  const { name, current, min, max, integer } = threshold;
  return (
    <tr>
      <th scope="row">
        <label htmlFor={id}>{thresholdLabel(name)}</label>
        <span className="t-xs muted" id={`${id}-h`} style={{ display: 'block', fontWeight: 400 }}>{thresholdHint(name)}</span>
      </th>
      <td className="nowrap">{withUnit(name, current)}</td>
      <td>
        <input className="input input-sm" id={id} type="number" inputMode="decimal" min={min} max={max} step={integer ? 1 : 'any'} value={value} placeholder="그대로" aria-describedby={`${id}-h`} aria-invalid={problem ? true : undefined} style={{ width: 110 }} onChange={(e) => onChange(e.target.value)} />
        {problem ? <span className="error-msg" role="alert">{problem}</span> : null}
      </td>
      <td className="nowrap t-sm muted">{rangeText(threshold)}</td>
    </tr>
  );
}
