// 결정 기록 작성(d5 §7.2, analytics §10.2·§10.3). commander만 보고, 이 판에서 걸린 규칙만 계기로 고른다.
import { useId, useState, type FormEvent, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { EventReport } from '@peaket/api-client/model';
import { failureOf } from '@/shared/api/ops-read';
import { useSendOnce } from '@/shared/api/send-once';
import { isOutcomeUnknown, OUTCOME_UNKNOWN_TEXT } from '@/shared/api/write-outcome';
import { PARTNER_NOTE_MAX, DECISION_TEXT_MAX, effectOf, emptyDraft, inputOf, problemsOf, triggeredRules, type DecisionDraft, type DraftProblems } from '../../../model/decision-draft';
import { createDecision, decisionsChanged } from '../../../model/decision-queries';
import { decisionProblemText, EVIDENCE_TEXT, KIND_TEXT, keysOf } from '../../../model/decision-text';
import { inputUnitOf, metricLabel, ruleLabel } from '../../../model/report-text';
import type { ReportStage } from '../../../model/report-view';

function Field({ label, problem, isWide = false, isOptional = false, children }: { label: string; problem?: string | undefined; isWide?: boolean; isOptional?: boolean; children(id: string, errorProps: { 'aria-invalid'?: true; 'aria-describedby'?: string }): ReactNode }) {
  const id = useId();
  return (
    <div className="field" style={isWide ? { gridColumn: '1 / -1' } : undefined}>
      <label className="label" htmlFor={id}>
        {label} {isOptional ? <span className="opt">(선택)</span> : '(필수)'}
      </label>
      {children(id, problem ? { 'aria-invalid': true, 'aria-describedby': `${id}-e` } : {})}
      {problem ? (
        <span className="error-msg" id={`${id}-e`}>
          <i className="ic ic-alert-circle" aria-hidden="true" />
          {problem}
        </span>
      ) : null}
    </div>
  );
}

/** 이 판에서 고를 수 있는 기대 효과 지표: 값이 있는 것 */
const metricChoices = (report: EventReport): string[] => (report.metrics ?? []).flatMap((m) => (m.name && m.value !== undefined ? [m.name] : []));

export interface DecisionFormProps {
  eventId: string;
  stage: ReportStage;
  report: EventReport;
  onSaved(): void;
}

export function DecisionForm({ eventId, stage, report, onSaved }: DecisionFormProps) {
  const client = useQueryClient();
  const sendOnce = useSendOnce();
  const rules = triggeredRules(report);
  const [draft, setDraft] = useState(() => emptyDraft(report));
  const [problems, setProblems] = useState<DraftProblems>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [isSending, setSending] = useState(false);

  const set = <K extends keyof DecisionDraft>(key: K, value: DecisionDraft[K]) => setDraft((d) => ({ ...d, [key]: value }));
  // 갱신 함수는 이벤트가 끝난 뒤에 돌 수 있어, 그 안에서는 e.currentTarget이 null이다. 값을 먼저 읽어 넘긴다
  const chooseMetric = (metric: string) => setDraft((d) => ({ ...d, metric, goal: '' }));
  const chooseRule = (rule: string) => setDraft((d) => ({ ...d, rule, ...effectOf(rules.find((r) => r.rule === rule)) }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const found = problemsOf(draft);
    setProblems(found);
    setFailure(null);
    if (Object.keys(found).length > 0) return;
    const input = inputOf(draft, eventId, stage);
    setSending(true);
    try {
      await sendOnce(input, (key) => createDecision(input, key));
      setDraft(emptyDraft(report));
      onSaved();
    } catch (error) {
      setFailure(isOutcomeUnknown(error) ? OUTCOME_UNKNOWN_TEXT : decisionProblemText(failureOf(error)));
    } finally {
      setSending(false);
    }
    void decisionsChanged(client);
  };

  const metrics = [...new Set([draft.metric, ...metricChoices(report)])].filter(Boolean);
  return (
    <form className="widget-body" noValidate aria-label="결정 기록 작성" onSubmit={(e) => void submit(e)}>
      {failure ? (
        <div className="error-summary" role="alert">
          <strong>결정 기록을 저장하지 못했습니다</strong>
          <span>{failure}</span>
        </div>
      ) : null}
      <div className="dash-form">
        <Field label="계기(걸린 규칙)" problem={problems.rule} isWide>
          {(id, error) => (
            <select className="input input-sm" id={id} {...error} value={draft.rule} onChange={(e) => chooseRule(e.currentTarget.value)}>
              {rules.map((r) => (
                <option key={r.rule} value={r.rule}>{`${ruleLabel(r.rule)} · 걸림 · ${stage}`}</option>
              ))}
            </select>
          )}
        </Field>
        <Field label="종류">
          {(id) => (
            <select className="input input-sm" id={id} value={draft.kind} onChange={(e) => set('kind', e.currentTarget.value as DecisionDraft['kind'])}>
              {keysOf(KIND_TEXT).map((kind) => (
                <option key={kind} value={kind}>
                  {KIND_TEXT[kind]}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label="근거 강도">
          {(id) => (
            <select className="input input-sm" id={id} value={draft.evidence} onChange={(e) => set('evidence', e.currentTarget.value as DecisionDraft['evidence'])}>
              {keysOf(EVIDENCE_TEXT).map((strength) => (
                <option key={strength} value={strength}>
                  {EVIDENCE_TEXT[strength]}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label="분석 요약" problem={problems.summary} isWide>
          {(id, error) => <textarea className="textarea" id={id} {...error} rows={3} maxLength={DECISION_TEXT_MAX} value={draft.summary} onChange={(e) => set('summary', e.currentTarget.value)} />}
        </Field>
        <Field label="결정" problem={problems.decision} isWide>
          {(id, error) => <textarea className="textarea" id={id} {...error} rows={3} maxLength={DECISION_TEXT_MAX} value={draft.decision} onChange={(e) => set('decision', e.currentTarget.value)} />}
        </Field>
        {draft.kind === 'PARTNER_RECOMMENDATION' ? (
          <Field label="파트너에게 보일 글" isWide isOptional>
            {(id) => (
              <>
                <textarea className="textarea" id={id} rows={2} maxLength={PARTNER_NOTE_MAX} aria-describedby={`${id}-hint`} value={draft.partnerNote} onChange={(e) => set('partnerNote', e.currentTarget.value)} />
                <span className="t-xs muted" id={`${id}-hint`}>
                  파트너의 공연 결과 화면에 이 글만 보입니다. 비우면 파트너에게 보이지 않습니다. 내부 기준 수치는 적지 마세요.
                </span>
              </>
            )}
          </Field>
        ) : null}
        <Field label="기대 효과 지표" problem={problems.metric}>
          {(id, error) => (
            <select className="input input-sm" id={id} {...error} value={draft.metric} onChange={(e) => chooseMetric(e.currentTarget.value)}>
              {draft.metric ? null : <option value="">지표를 골라 주세요</option>}
              {metrics.map((name) => (
                <option key={name} value={name}>
                  {metricLabel(name)}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label={`목표 값${inputUnitOf(draft.metric) ? `(${inputUnitOf(draft.metric)})` : ''}`} problem={problems.goal}>
          {(id, error) => (
            <span className="row" style={{ gap: 8 }}>
              <input className="input input-sm grow" id={id} {...error} type="text" inputMode="decimal" value={draft.goal} onChange={(e) => set('goal', e.currentTarget.value)} />
              <select className="input input-sm" aria-label="목표 방향" style={{ width: 96 }} value={draft.direction} onChange={(e) => set('direction', e.currentTarget.value as DecisionDraft['direction'])}>
                <option value=">=">이상</option>
                <option value="<=">이하</option>
              </select>
            </span>
          )}
        </Field>
        <Field label="확인 시점(다음 몇 회차 뒤)" problem={problems.checkAfterEvents}>
          {(id, error) => <input className="input input-sm" id={id} {...error} type="text" inputMode="numeric" value={draft.checkAfterEvents} onChange={(e) => set('checkAfterEvents', e.currentTarget.value)} />}
        </Field>
        <Field label="관련 문서" isOptional>
          {(id) => <input className="input input-sm" id={id} type="text" maxLength={200} placeholder="예: 정책이나 설정 변경 번호" value={draft.ref} onChange={(e) => set('ref', e.currentTarget.value)} />}
        </Field>
        <Field label="되돌릴 조건" problem={problems.revertCondition} isWide>
          {(id, error) => <textarea className="textarea" id={id} {...error} rows={2} maxLength={DECISION_TEXT_MAX} value={draft.revertCondition} onChange={(e) => set('revertCondition', e.currentTarget.value)} />}
        </Field>
      </div>
      <div className="row between wrap" style={{ gap: 12 }}>
        <p className="t-xs muted">규칙은 검토를 열 뿐 결정을 강제하지 않습니다. 다음 회차 리포트가 기대 효과 대비 결과를 붙입니다.</p>
        <button className="btn btn-primary" type="submit" disabled={isSending}>
          {isSending ? '남기는 중…' : '결정 기록을 남깁니다'}
        </button>
      </div>
    </form>
  );
}
