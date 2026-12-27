// SCR-045 알림 다시 보내기(createOpsNotificationResend, cs_lead, F-06-9): 사유 대화상자 → 재인증(act OPS_COMMAND) →
// Idempotency-Key·X-Requested-With·X-Reauth-Token → 202 → 목록 다시 읽기.
// 토큰은 메모리에만 두고 그 요청 하나에 쓰며, 사유 초안은 화면 상태에만 둔다(브라우저 저장소 0).
import { useRef, useState } from 'react';
import { RESEND_REASON_MAX, resendErrorOf, resendKeyAfter, resendReasonLength, type DeliveryView, type ProblemLike } from './deliveries';
import { ops, type DeskNotice } from './use-case-desk';

export interface ResendDraft {
  delivery: DeliveryView;
  reason: string;
  error: string | null;
  busy: boolean;
}

export function useDeliveryResend({ load, setNotice }: { load: () => Promise<void>; setNotice: (notice: DeskNotice | null) => void }) {
  const [draft, setDraft] = useState<ResendDraft | null>(null);
  const [isReauthOpen, setReauthOpen] = useState(false);
  const token = useRef<string | null>(null);
  /** 다시 써야 하는 멱등 키(대상·사유별). 창을 닫았다 열어 같은 내용을 보내도 고객에게 두 번 가지 않는다 */
  const keptKeys = useRef(new Map<string, string>());
  const reasonRef = useRef<HTMLTextAreaElement>(null);
  const focusReason = () => requestAnimationFrame(() => reasonRef.current?.focus());

  const open = (delivery: DeliveryView) => {
    setNotice(null);
    setDraft({ delivery, reason: '', error: null, busy: false });
    focusReason();
  };

  const close = () => {
    if (draft?.busy) return;
    setDraft(null);
  };

  const send = async (delivery: DeliveryView, reason: string, requestKey: string, reauthToken: string) => {
    const { createOpsNotificationResend } = await ops();
    return createOpsNotificationResend(delivery.deliveryId, { reason }, { headers: { 'Idempotency-Key': requestKey, 'X-Requested-With': 'XMLHttpRequest', 'X-Reauth-Token': reauthToken } as HeadersInit });
  };

  const submit = async (reauthToken?: string) => {
    if (!draft) return;
    const reason = draft.reason.trim();
    const length = resendReasonLength(reason);
    if (length < 1 || length > RESEND_REASON_MAX) {
      setDraft({ ...draft, error: '사유는 1~200자로 적어 주세요' });
      focusReason();
      return;
    }
    if (!reauthToken) {
      setReauthOpen(true);
      return;
    }
    const content = JSON.stringify([draft.delivery.deliveryId, reason]);
    const requestKey = keptKeys.current.get(content) ?? crypto.randomUUID();
    const keepKey = (attempt: { status: number; type?: string }) => {
      const kept = resendKeyAfter(requestKey, attempt);
      if (kept === null) keptKeys.current.delete(content);
      else keptKeys.current.set(content, kept);
    };
    setDraft({ ...draft, reason, busy: true, error: null });
    setNotice(null);
    try {
      await send(draft.delivery, reason, requestKey, reauthToken);
      keepKey({ status: 202 });
      token.current = null;
      setDraft(null);
      setNotice({ tone: 'ok', text: '다시 보내기를 요청했습니다. 결과는 목록의 상태로 확인해 주세요' });
      await load();
    } catch (e) {
      const mapped = resendErrorOf(e as ProblemLike);
      const problemOf = (e ?? {}) as ProblemLike;
      const status = typeof problemOf.status === 'number' ? problemOf.status : 0;
      const type = typeof problemOf.type === 'string' ? problemOf.type.split('/').pop() : undefined;
      keepKey({ status, ...(type ? { type } : {}) });
      // 재인증 토큰은 한 번 쓰면 끝난다. 다음 시도는 새로 인증한다
      token.current = null;
      setDraft({ ...draft, reason, busy: false, error: mapped.text });
    }
  };

  return {
    draft,
    reasonRef,
    isReauthOpen,
    open,
    close,
    setReason: (reason: string) => setDraft((now) => now && { ...now, reason, error: null }),
    submit: () => void submit(token.current ?? undefined),
    openReauth: () => setReauthOpen(true),
    closeReauth: () => setReauthOpen(false),
    /** 재인증을 마치면 그 토큰으로 바로 보낸다 */
    submitWithToken: (reauthToken: string) => {
      token.current = reauthToken;
      setReauthOpen(false);
      void submit(reauthToken);
    },
  };
}
