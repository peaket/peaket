// SCR-070 ⑥ 결정 남기기: 규칙을 바꾸기로 한 까닭을 결정 기록(봇 정책)으로 쓴다. 이 시험이 계기로 들어간다(ADR-0701). commander만 쓴다.
// 규칙은 여기서 바뀌지 않는다. 새 규칙은 검토와 배포로 낸다(forensic-replay §3.2).
import { useId, useState, type FormEvent } from 'react';
import type { DecisionRecordInput } from '@peaket/api-client/model';
import { toast } from '@peaket/ds/Toast';
import { Overlay } from '@/shared/ui/Overlay';
import { changesText, type Trial } from '../model/rule-trials';
import type { InvestigationDesk } from '../model/use-investigation-desk';

export interface TrialDecisionDialogProps {
  eventId: string;
  trial: Trial;
  desk: InvestigationDesk;
  onClose(): void;
}

/** 규칙을 바꾼 효과는 소명이 인정된 비율(잘못 건 비율)로 확인한다 */
const EFFECT_METRIC = 'fraud_appeal_acceptance_rate';
const CHECK_AFTER_EVENTS = 2;

export function TrialDecisionDialog({ eventId, trial, desk, onClose }: TrialDecisionDialogProps) {
  const id = useId();
  const [summary, setSummary] = useState('');
  const [decision, setDecision] = useState('');
  const [goal, setGoal] = useState('');
  const [error, setError] = useState('');

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const percent = Number(goal);
    if (!summary.trim() || !decision.trim()) return setError('무엇을 보고 무엇을 하기로 했는지 적어 주세요');
    if (goal.trim() === '' || !Number.isFinite(percent) || percent < 0 || percent > 100) return setError('목표 비율을 0에서 100 사이로 적어 주세요');
    setError('');
    const body: DecisionRecordInput = {
      eventId,
      fraudRuleTrialId: trial.trialId,
      kind: 'BOT_POLICY',
      evidenceStrength: 'WEAK',
      summary: summary.trim(),
      decision: decision.trim(),
      expectedEffect: { metric: EFFECT_METRIC, target: `<=${percent / 100}`, checkAfterEvents: CHECK_AFTER_EVENTS },
    };
    const result = await desk.run(async (send) => {
      const { createOpsDecision } = await import('@peaket/api-client/endpoints/ops');
      return send(['trial-decision', body], (key) => createOpsDecision(body, { headers: { 'Idempotency-Key': key } }));
    });
    if (!result.isDone) return setError(result.message);
    toast.success('결정을 남겼습니다. 대시보드의 결정 기록에서 볼 수 있습니다');
    onClose();
  };

  return (
    <Overlay onClose={() => (desk.isBusy ? undefined : onClose())}>
      <form className="dialog" role="dialog" aria-modal="true" aria-labelledby={`${id}-t`} aria-describedby={`${id}-d`} style={{ maxWidth: 520 }} onSubmit={(e) => void submit(e)}>
        <h2 className="dialog-title" id={`${id}-t`}>결정 남기기</h2>
        <p className="t-sm">{changesText(trial)}</p>
        <p className="t-sm muted" id={`${id}-d`}>이 시험을 근거로 남깁니다. 규칙은 바로 바뀌지 않고, 검토와 배포를 거쳐 다음에 시작하는 회차부터 바뀝니다. 한 회차의 결과만으로 정하지 마세요</p>
        <label className="field" htmlFor={`${id}-s`}>
          <span className="label">무엇을 보았나(필수)</span>
          <textarea className="textarea" id={`${id}-s`} maxLength={4000} value={summary} onChange={(e) => setSummary(e.target.value)} />
        </label>
        <label className="field" htmlFor={`${id}-c`}>
          <span className="label">무엇을 하기로 했나(필수)</span>
          <textarea className="textarea" id={`${id}-c`} maxLength={4000} value={decision} onChange={(e) => setDecision(e.target.value)} />
        </label>
        <label className="field" htmlFor={`${id}-g`}>
          <span className="label">소명이 인정되는 비율을 몇 % 아래로 낮출까(필수)</span>
          <input className="input" id={`${id}-g`} type="number" min={0} max={100} step="any" value={goal} onChange={(e) => setGoal(e.target.value)} />
          <span className="hint">잘못 건 비율입니다. 다음 {CHECK_AFTER_EVENTS}개 회차 뒤에 맞았는지 확인합니다</span>
        </label>
        {error ? <p className="error-msg" role="alert">{error}</p> : null}
        <div className="dialog-actions">
          <button className="btn btn-outline" type="button" disabled={desk.isBusy} onClick={onClose}>닫기</button>
          <button className="btn btn-primary" type="submit" disabled={desk.isBusy}>{desk.isBusy ? '남기는 중…' : '결정을 남깁니다'}</button>
        </div>
      </form>
    </Overlay>
  );
}
