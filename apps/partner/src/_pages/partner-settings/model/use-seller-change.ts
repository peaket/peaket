// 판매자 정보 변경 요청의 입력과 호출(LCH-170, openapi createPartnerSellerProfileChangeRequest, d5 §6.1 ⑧).
// 화면이 다시 읽는 동안 대화상자가 잠깐 사라져도 적은 값이 남도록, 입력을 대화상자가 아니라 여기 둔다.
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { createSellerProfileChangeRequest, type SellerProfileField } from '@/shared/api/partner-live';
import { isAnswerLost, isProblem } from '@/shared/api/problem';
import { sellerProfileQuery } from '@/shared/api/queries/account';
import { useAttemptKeys } from '@/shared/lib/use-attempt-keys';
import { useSending } from '@/shared/lib/use-sending';
import { SELLER_CHANGE_ANSWER_LOST, sellerChangeBody, sellerChangeDraftError, sellerChangeProblemMessage, sellerChangeSuccessText, type SellerChangeDraft, type SellerLiveMessage } from './seller-live';

export interface SellerChangeOptions {
  isMember: boolean;
  noteRefusal: (error: unknown) => boolean;
  /** 화면이 판매자 정보를 다 읽었는가. 아니면 내지 않는다 */
  isReady: boolean;
}

export function useSellerChange({ isMember, noteRefusal, isReady }: SellerChangeOptions) {
  const queryClient = useQueryClient();
  const { isSending: busy, send } = useSending();
  const attempts = useAttemptKeys();
  const rereadProfile = () => void queryClient.invalidateQueries({ queryKey: sellerProfileQuery.queryKey });
  const [message, setMessage] = useState<SellerLiveMessage | null>(null);
  const [isOpen, setIsOpen] = useState(false);
  const [checked, setChecked] = useState<readonly SellerProfileField[]>([]);
  const [values, setValues] = useState<Partial<Record<SellerProfileField, string>>>({});
  const [evidenceRef, setEvidenceRef] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  function open() {
    if (isMember) return;
    setChecked([]);
    setValues({});
    setEvidenceRef('');
    setFormError(null);
    setIsOpen(true);
  }

  function close() {
    if (busy) return;
    setIsOpen(false);
    setFormError(null);
  }

  function toggle(field: SellerProfileField) {
    setChecked((prev) => {
      if (prev.includes(field)) {
        setValues((v) => {
          const next = { ...v };
          delete next[field];
          return next;
        });
        return prev.filter((f) => f !== field);
      }
      return [...prev, field];
    });
  }

  function submit() {
    if (!isReady) return;
    const draft: SellerChangeDraft = { ...collectDraft(checked, values), evidenceRef };
    const invalid = sellerChangeDraftError(draft);
    if (invalid) {
      setFormError(invalid);
      return;
    }
    void send(() => request(draft));
  }

  async function request(draft: SellerChangeDraft) {
    setFormError(null);
    const body = sellerChangeBody(draft);
    try {
      const state = await attempts.send('seller-change', JSON.stringify(body), (idempotencyKey) => createSellerProfileChangeRequest(body, idempotencyKey));
      // 다시 읽던 옛 답이 늦게 와 새 값을 덮지 않게 먼저 끊는다
      await queryClient.cancelQueries({ queryKey: sellerProfileQuery.queryKey });
      // 새 요청이 가장 최근 요청이 되므로 앞 요청의 결과는 지운다(settlement §6 '어느 결과를 보이나')
      queryClient.setQueryData(sellerProfileQuery.queryKey, (old) => old && { ...old, pendingChange: state, lastDecision: null });
      setIsOpen(false);
      setMessage({ kind: 'success', text: sellerChangeSuccessText(state) });
    } catch (e) {
      const problem = isProblem(e) ? e : null;
      if (problem && noteRefusal(problem)) {
        setIsOpen(false);
        setMessage({ kind: 'error', text: sellerChangeProblemMessage(problem) });
      } else if (isAnswerLost(e)) {
        // 적은 값을 두어 같은 내용을 앞의 키로 다시 보낼 수 있게 한다
        setFormError(SELLER_CHANGE_ANSWER_LOST);
        rereadProfile();
      } else if (problem && problem.status === 409) {
        // 다른 사람이 먼저 냈거나 이 요청이 이미 접수됐다. 검토 중 요청을 다시 읽어 배지로 보인다
        setIsOpen(false);
        setMessage({ kind: 'error', text: sellerChangeProblemMessage(problem) });
        rereadProfile();
      } else if (problem) {
        setFormError(sellerChangeProblemMessage(problem));
      }
    }
  }

  return {
    isOpen,
    busy,
    message,
    open,
    close,
    checked,
    toggle,
    values,
    setValue: (field: SellerProfileField, value: string) => setValues((v) => ({ ...v, [field]: value })),
    evidenceRef,
    setEvidenceRef,
    formError,
    submit,
  };
}

export type SellerChange = ReturnType<typeof useSellerChange>;

/** 체크한 항목만 담는다. 체크하지 않은 칸은 본문에서 뺀다 */
function collectDraft(checked: readonly SellerProfileField[], values: Partial<Record<SellerProfileField, string>>): SellerChangeDraft {
  const picked: Partial<Record<SellerProfileField, string>> = {};
  for (const field of checked) picked[field] = values[field] ?? '';
  return { values: picked };
}
