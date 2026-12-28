// SCR-045 알림을 다시 보낼 사유를 받는 대화상자(d5 §7.6). 보내기는 model/use-delivery-resend.ts가 한다.
import type { RefObject } from 'react';
import { RESEND_REASON_MAX, channelText, deliveryKindLabel, resendReasonLength } from '../model/deliveries';
import type { ResendDraft } from '../model/use-delivery-resend';
import { ActionDialog } from './ActionDialog';

interface ResendDialogProps {
  draft: ResendDraft;
  reasonRef: RefObject<HTMLTextAreaElement | null>;
  onSubmit(): void;
  onCancel(): void;
  onReason(reason: string): void;
  onReauth(): void;
}

export function ResendDialog({ draft, reasonRef, onSubmit, onCancel, onReason, onReauth }: ResendDialogProps) {
  const { delivery, reason, error, busy } = draft;
  return (
    <ActionDialog
      name="resend"
      title="알림을 다시 보낼까요?"
      description={`${deliveryKindLabel(delivery.kind)} · ${channelText(delivery)} · 받는 사람 ${delivery.recipientMasked ?? '—'}. 같은 배송은 3회, 같은 주문은 하루 3회까지 다시 보낼 수 있습니다.`}
      submitLabel="다시 보내기"
      busy={busy}
      error={
        error ? (
          <>
            {error}
            {error.includes('다시 인증') ? (
              <>
                {' '}
                <button className="link" type="button" onClick={onReauth}>
                  다시 인증하기
                </button>
              </>
            ) : null}
          </>
        ) : null
      }
      onSubmit={onSubmit}
      onClose={onCancel}
    >
      <label className="field">
        <span className="label">사유(필수, 1~200자)</span>
        <textarea className="textarea" ref={reasonRef} rows={3} value={reason} onChange={(e) => onReason(e.target.value)} aria-invalid={error ? 'true' : undefined} autoComplete="off" />
        <span className="hint">
          {resendReasonLength(reason)}/{RESEND_REASON_MAX}
        </span>
      </label>
    </ActionDialog>
  );
}
