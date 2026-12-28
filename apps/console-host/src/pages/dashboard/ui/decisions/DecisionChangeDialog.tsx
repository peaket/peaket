// 확인 결과 정하기·파트너 응답 적기·철회 창. 확인 결과와 철회는 한 번뿐이라 그렇다고 알린다.
import { useState, type FormEvent } from 'react';
import type { DecisionRecord, UpdateOpsDecisionBody } from '@peaket/api-client/model';
import { Overlay } from '@/shared/ui/Overlay';
import { effectText, keysOf, RESPONSE_TEXT, RESULT_TEXT, type CheckResult, type PartnerResponse } from '../../model/decision-text';
import { useDecisionChange } from '../../model/use-decision-change';
import type { DecisionChange } from './DecisionCard';

const COPY: Record<DecisionChange, { title: string; text: string; submit: string; done: string }> = {
  check: {
    title: '확인 결과를 정할까요?',
    text: '기대한 효과가 났는지 정합니다. 정하고 나면 이 결정은 더 고칠 수 없습니다.',
    submit: '확인 결과 정하기',
    done: '확인 결과를 정했습니다.',
  },
  response: { title: '파트너 응답 적기', text: '권고를 받은 파트너가 어떻게 하기로 했는지 적습니다.', submit: '응답 저장', done: '파트너 응답을 적었습니다.' },
  withdraw: { title: '이 결정을 철회할까요?', text: '철회하면 되돌릴 수 없고 다음 리포트에서 확인하지 않습니다.', submit: '철회합니다', done: '결정을 철회했습니다.' },
};

function RadioGroup<K extends string>({ legend, texts, value, onChange }: { legend: string; texts: Record<K, string>; value: K | null; onChange(value: K): void }) {
  return (
    <fieldset className="field">
      <legend className="label">{legend}</legend>
      <div className="row wrap" style={{ gap: '6px 14px', paddingTop: 6 }}>
        {keysOf(texts).map((key) => (
          <label key={key} className="check-row t-sm">
            <input className="rd" type="radio" name={legend} checked={value === key} onChange={() => onChange(key)} />
            {texts[key]}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export interface DecisionChangeDialogProps {
  decision: DecisionRecord & { decisionId: string };
  change: DecisionChange;
  onClose(): void;
  onDone(message: string): void;
}

export function DecisionChangeDialog({ decision, change, onClose, onDone }: DecisionChangeDialogProps) {
  const { current, problem, isSending, send } = useDecisionChange(decision.decisionId);
  const [result, setResult] = useState<CheckResult | null>(null);
  const [response, setResponse] = useState<PartnerResponse | null>(decision.partnerResponse ?? null);
  const shown = current?.decision ?? decision;
  const isOpen = shown.status === 'AWAITING_CHECK';
  const { title, text, submit, done } = COPY[change];

  const body: UpdateOpsDecisionBody | null =
    change === 'withdraw' ? { status: 'WITHDRAWN' } : change === 'check' ? result && { checkResult: result } : response && { partnerResponse: response };
  const canSend = body !== null && current !== null && isOpen && !isSending;

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (canSend && (await send(body))) onDone(done);
  };
  return (
    <Overlay onClose={isSending ? () => undefined : onClose}>
      <form className="dialog" role="dialog" aria-modal="true" aria-labelledby="dc-title" onSubmit={(e) => void onSubmit(e)}>
        <h2 className="dialog-title" id="dc-title">
          {title}
        </h2>
        <p className="t-sm">{text}</p>
        <div className="col t-sm" style={{ gap: 4 }}>
          <span className="fw-b dash-prewrap">{shown.decision}</span>
          <span className="muted">기대 효과: {effectText(shown.expectedEffect)}</span>
        </div>
        {change === 'check' ? <RadioGroup legend="확인 결과" texts={RESULT_TEXT} value={result} onChange={setResult} /> : null}
        {change === 'response' ? <RadioGroup legend="파트너 응답" texts={RESPONSE_TEXT} value={response} onChange={setResponse} /> : null}
        {current === null && !problem ? (
          <p className="t-xs muted" role="status">
            지금 내용을 확인하는 중입니다…
          </p>
        ) : null}
        {problem || !isOpen ? (
          <p className="error-msg" role="alert">
            <i className="ic ic-alert-circle" aria-hidden="true" />
            {problem ?? '이미 확인했거나 철회한 결정입니다'}
          </p>
        ) : null}
        <div className="dialog-actions">
          <button className="btn btn-secondary" type="button" onClick={onClose} disabled={isSending}>
            닫기
          </button>
          <button className={change === 'withdraw' ? 'btn btn-danger' : 'btn btn-primary'} type="submit" disabled={!canSend}>
            {isSending ? '보내는 중…' : submit}
          </button>
        </div>
      </form>
    </Overlay>
  );
}
