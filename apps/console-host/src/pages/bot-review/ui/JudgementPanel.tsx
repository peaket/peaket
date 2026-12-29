// SCR-067 표본 하나의 판정 입력과 기록(FR-049). 표본마다 새로 열어(key) 앞 표본의 판정·근거·멱등 키가 다른 표본에 기록되지 않게 한다.
import { useRef, useState } from 'react';
import {
  canSubmit,
  EVIDENCE_KINDS,
  needsEvidence,
  submitBlockReason,
  VERDICTS,
  verdictLabel,
  type EvidenceKind,
  type ReviewKind,
  type SampleRow,
  type Verdict,
} from '../model/review';
import type { Judgement, JudgementOutcome } from '../model/use-sample-judgement';

const VERDICT_HINT: Readonly<Record<Verdict, string>> = {
  HUMAN: '사람이 조작한 것으로 봅니다',
  BOT: '자동화 도구가 조작한 것으로 봅니다',
  UNDECIDED: '근거가 부족해 정하지 않습니다',
};

interface JudgementPanelProps {
  sample: SampleRow;
  reviewKind: ReviewKind;
  isBusy: boolean;
  onJudge: (judgement: Judgement, idempotencyKey: string) => Promise<JudgementOutcome>;
}

export function JudgementPanel({ sample, reviewKind, isBusy, onJudge }: JudgementPanelProps) {
  const [verdict, setVerdict] = useState<Verdict | null>(null);
  const [evidence, setEvidence] = useState<readonly EvidenceKind[]>([]);
  /** 503 재시도는 같은 Idempotency-Key로 보낸다(B15) */
  const unsettledKey = useRef<string | null>(null);
  const blockReason = submitBlockReason(reviewKind, verdict, evidence);

  const chooseVerdict = (value: Verdict) => {
    setVerdict(value);
    if (value !== 'BOT') setEvidence([]);
  };

  const toggleEvidence = (kind: EvidenceKind) => {
    setEvidence((prev) => (prev.includes(kind) ? prev.filter((k) => k !== kind) : [...prev, kind]));
  };

  const submit = async () => {
    if (isBusy || verdict === null || !canSubmit(reviewKind, verdict, evidence)) return;
    const key = unsettledKey.current ?? crypto.randomUUID();
    unsettledKey.current = key;
    const outcome = await onJudge({ sampleId: sample.sampleId, verdict, evidence }, key);
    if (outcome !== 'retry-same-key') unsettledKey.current = null;
    if (outcome === 'recorded') {
      setVerdict(null);
      setEvidence([]);
    }
  };

  return (
    <section className="widget span-4" aria-labelledby="bot-review-verdict">
      <div className="widget-head"><h2 className="t-sm fw-b" id="bot-review-verdict">판정</h2></div>
      <div className="widget-body col" style={{ padding: 16, gap: 14 }}>
        <fieldset className="col" style={{ gap: 10, border: 0, margin: 0, padding: 0 }} role="radiogroup" aria-labelledby="bot-review-verdict-legend">
          <legend className="label" id="bot-review-verdict-legend" style={{ marginBottom: 6 }}>이 세션의 판정 (필수)</legend>
          {VERDICTS.map((value) => (
            <label className="check-row" key={value} htmlFor={`judgement-${sample.sampleId}-${value}`}>
              <input
                className="rd"
                type="radio"
                name={`judgement-${sample.sampleId}`}
                id={`judgement-${sample.sampleId}-${value}`}
                checked={verdict === value}
                disabled={isBusy}
                onChange={() => chooseVerdict(value)}
              />
              <span className="col">
                <strong className="fw-b">{verdictLabel(value)}</strong>
                <span className="t-sm muted">
                  {VERDICT_HINT[value]}
                </span>
              </span>
            </label>
          ))}
        </fieldset>

        {needsEvidence(reviewKind, verdict) ? (
          <fieldset className="col" style={{ gap: 8, border: 0, margin: 0, padding: 0 }}>
            <legend className="label">행동 요약 밖의 근거 (하나 이상 필수)</legend>
            {EVIDENCE_KINDS.map((e) => (
              <label className="check-row" key={e.kind} htmlFor={`evidence-${e.kind}`}>
                <input className="cb"
                  type="checkbox"
                  id={`evidence-${e.kind}`}
                  checked={evidence.includes(e.kind)}
                  disabled={isBusy}
                  onChange={() => toggleEvidence(e.kind)}
                />
                <span className="t-sm">{e.label}</span>
              </label>
            ))}
            <p className="t-xs muted">행동 요약만으로는 봇으로 기록하지 않습니다.</p>
          </fieldset>
        ) : null}

        <button className="btn btn-primary btn-block" type="button" disabled={isBusy || blockReason !== null} aria-describedby="bot-review-why" onClick={() => void submit()}>
          {isBusy ? '기록하는 중…' : '기록하고 다음 표본으로'}
          <i className="ic ic-arrow-right" aria-hidden="true" />
        </button>
        <p className="hint" id="bot-review-why">{blockReason ?? '기록에는 세션 가명과 판정 결과·근거 종류만 남습니다.'}</p>
        <p className="t-xs muted">판정은 표본마다 한 번입니다. 새로고침하면 서버에서 다시 읽고, 기록한 표본은 목록에서 사라집니다.</p>
      </div>
    </section>
  );
}
