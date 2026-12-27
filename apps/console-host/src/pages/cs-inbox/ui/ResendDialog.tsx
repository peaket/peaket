// SCR-045 알림을 다시 보낼 사유를 받는 대화상자(d5 §7.6). 보내기는 model/use-delivery-resend.ts가 한다.
import type { KeyboardEvent, RefObject } from 'react';
import { RESEND_REASON_MAX, channelText, deliveryKindLabel, resendReasonLength } from '../model/deliveries';
import type { ResendDraft } from '../model/use-delivery-resend';

export function ResendDialog(p: {
  draft: ResendDraft;
  reasonRef: RefObject<HTMLTextAreaElement | null>;
  onSubmit(): void;
  onCancel(): void;
  onReason(reason: string): void;
  onReauth(): void;
}) {
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      p.onCancel();
    }
  };
  const length = resendReasonLength(p.draft.reason);
  return (
    <div className="widget" role="dialog" aria-modal="true" aria-labelledby="h-resend" aria-describedby="d-resend" onKeyDown={onKeyDown}>
      <div className="widget-body col" style={{ gap: 10 }}>
        <h3 className="t-sm fw-b" id="h-resend">
          알림을 다시 보낼까요?
        </h3>
        <p className="t-sm" id="d-resend">
          {deliveryKindLabel(p.draft.delivery.kind)} · {channelText(p.draft.delivery)} · 받는 사람 {p.draft.delivery.recipientMasked ?? '—'}. 같은 배송은 3회, 같은 주문은 하루 3회까지 다시 보낼 수 있습니다.
        </p>
        <label className="field">
          <span className="field-label">사유(필수, 1~200자)</span>
          <textarea className="input" ref={p.reasonRef} rows={3} value={p.draft.reason} onChange={(e) => p.onReason(e.target.value)} aria-invalid={p.draft.error ? 'true' : undefined} autoComplete="off" />
          <span className="t-xs muted">{length}/{RESEND_REASON_MAX}</span>
        </label>
        {p.draft.error ? (
          <p className="t-sm" role="alert" style={{ color: 'var(--danger)' }}>
            {p.draft.error}
            {p.draft.error.includes('다시 인증') ? (
              <>
                {' '}
                <button className="link" type="button" onClick={p.onReauth}>
                  다시 인증하기
                </button>
              </>
            ) : null}
          </p>
        ) : null}
        <div className="row" style={{ gap: 8 }}>
          <button className="btn btn-primary" type="button" disabled={p.draft.busy} onClick={p.onSubmit}>
            {p.draft.busy ? '보내는 중…' : '다시 보내기'}
          </button>
          <button className="btn btn-outline" type="button" disabled={p.draft.busy} onClick={p.onCancel}>
            취소
          </button>
        </div>
      </div>
    </div>
  );
}