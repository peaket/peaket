// Go/No-Go 판정 대화상자(C-T25 ①, d5 §7.2 '[[ Go/No-Go 판정 ]] → 대화상자: 권고 실패 사유 { }, No-Go를 기록하면 입장 일시정지와 공지를 보내는 대화상자로 이어진다, ADR-0677 결정 3).
// 판정 값은 보내지 않는다: 서버가 항목을 다시 계산해 정한다(ASVS 8.2.3). 화면이 보내는 것은 실패한 권고 항목의 사유뿐이다.
import { useState } from 'react';
import { Overlay } from '@/shared/ui/Overlay';
import { useJudgement } from '../../model/use-judgement';
import { itemLabel, type Readiness } from './ReadinessChecklist';

/** 사유 하나의 상한(openapi OpsGoNoGoJudgementRequest) */
const REASON_MAX = 500;

export interface JudgementDialogProps {
  readiness: Readiness;
  onClose(): void;
  onRecorded(verdict: 'go' | 'no-go'): void;
}

export function JudgementDialog({ readiness, onClose, onRecorded }: JudgementDialogProps) {
  const { eventId, preview } = readiness;
  const { isSending, problem, send } = useJudgement(eventId);
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const isNoGo = preview.verdict === 'no-go';
  const written = Object.fromEntries(preview.failedRecommended.map((key) => [key, (reasons[key] ?? '').trim()]));
  const isMissingReason = Object.values(written).some((reason) => reason === '');

  const record = async () => {
    const verdict = await send(written);
    if (verdict) onRecorded(verdict);
  };
  return (
    <Overlay onClose={isSending ? () => undefined : onClose}>
      <form
        className="dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="dlg-gng-title"
        onSubmit={(e) => {
          e.preventDefault();
          if (!isMissingReason && !isSending) void record();
        }}
      >
        <h2 className="dialog-title" id="dlg-gng-title">
          {`Go/No-Go 판정 · 지금 결과 ${isNoGo ? 'No-Go' : 'Go'}`}
        </h2>
        {preview.failedRequired.length > 0 ? (
          <div className="col" style={{ gap: 4 }}>
            <h3 className="eyebrow">실패한 필수 항목</h3>
            <ul className="col t-sm">
              {preview.failedRequired.map((key) => (
                <li key={key}>{itemLabel(key)}</li>
              ))}
            </ul>
          </div>
        ) : null}
        {isNoGo ? <p className="t-sm fw-b">No-Go로 기록해도 저절로 멈추는 것은 없습니다. 기록하면 대기열 들여보내기 멈춤과 대기실 공지를 보내는 창이 이어서 열립니다.</p> : <p className="t-sm">필수 항목이 모두 통과했습니다. Go로 기록합니다.</p>}
        {preview.failedRecommended.map((key) => (
          <label key={key} className="field">
            <span className="label">{`권고 실패 사유 · ${itemLabel(key)} (필수)`}</span>
            <textarea className="textarea" rows={2} maxLength={REASON_MAX} required value={reasons[key] ?? ''} onChange={(e) => setReasons((r) => ({ ...r, [key]: e.target.value }))} />
          </label>
        ))}
        <p className="t-xs muted">판정은 서버가 지금 항목으로 다시 계산해 정하고, 판정과 사유는 감사 로그에 남습니다.</p>
        {problem ? (
          <p className="error-msg" role="alert">
            <i className="ic ic-alert-circle" aria-hidden="true" />
            {problem}
          </p>
        ) : null}
        <div className="dialog-actions">
          <button className="btn btn-secondary" type="button" onClick={onClose} disabled={isSending}>
            닫기
          </button>
          <button className="btn btn-primary" type="submit" disabled={isSending || isMissingReason}>
            {isSending ? '기록하는 중…' : '판정 기록'}
          </button>
        </div>
      </form>
    </Overlay>
  );
}
