// SCR-065 파트너사 등록의 처리: 초안과 칸 오류를 들고, 확인한 본문을 멱등 키와 함께 보낸다.
import { useEffect, useRef, useState } from 'react';
import { promotersChanged } from '@/shared/api/promoters-query';
import {
  EMPTY_REGISTRATION,
  REGISTRATION_FIELDS,
  editRegistration,
  registrationOf,
  registrationProblemMessage,
  type PromoterRegistrationDraft,
  type RegistrationErrors,
  type RegistrationField,
} from './promoter-registration';
import type { PromoterDesk } from './use-promoter-desk';

export interface PromoterRegistrationOptions {
  desk: PromoterDesk;
  onClose(): void;
  onCreated(promoterId: string): void;
}

export function usePromoterRegistration({ desk, onClose, onCreated }: PromoterRegistrationOptions) {
  const [{ draft, errors }, setForm] = useState<{ draft: PromoterRegistrationDraft; errors: RegistrationErrors }>({ draft: EMPTY_REGISTRATION, errors: {} });
  const inputs = useRef<Partial<Record<RegistrationField, HTMLInputElement | null>>>({});
  // 보낸 뒤의 오류만 첫 칸으로 초점을 옮긴다(d2 §3.1). 칸을 고쳐 오류가 줄어들 때는 옮기지 않는다.
  const shouldFocusError = useRef(false);
  useEffect(() => {
    if (!shouldFocusError.current) return;
    shouldFocusError.current = false;
    const first = REGISTRATION_FIELDS.find((field) => errors[field]);
    if (first) inputs.current[first]?.focus();
  }, [errors]);

  const showErrors = (next: RegistrationErrors) => {
    shouldFocusError.current = true;
    setForm((prev) => ({ ...prev, errors: next }));
    desk.setNotice({ tone: 'bad', text: '표시한 칸을 확인해 주세요. 아직 등록하지 않았습니다.' });
  };

  const send = async () => {
    if (desk.isBusy) return;
    const { client, setNotice, setBusy, keepNoticeUntil, sendOnce } = desk;
    const checked = registrationOf(draft);
    if (!checked.ok) {
      showErrors(checked.errors);
      return;
    }
    const { body } = checked;
    setBusy(true);
    try {
      const { createOpsPromoter } = await import('@peaket/api-client/endpoints/ops');
      const created = await sendOnce(['promoter', body], (key) => createOpsPromoter(body, { headers: { 'idempotency-key': key } }));
      onClose();
      setForm({ draft: EMPTY_REGISTRATION, errors: {} });
      const { promoterId } = created.data as unknown as { promoterId: string };
      setNotice({ tone: 'ok', text: '파트너사와 첫 계약을 등록했습니다.' });
      keepNoticeUntil(promoterId);
      await promotersChanged(client);
      onCreated(promoterId);
    } catch (error) {
      setNotice({ tone: 'bad', text: registrationProblemMessage(error) });
    } finally {
      setBusy(false);
    }
  };

  return {
    draft,
    errors,
    isBusy: desk.isBusy,
    edit: (change: Partial<PromoterRegistrationDraft>) => setForm((prev) => editRegistration(prev, change)),
    /** 오류 칸으로 초점을 옮기려고 입력 요소를 기억한다 */
    inputRef: (field: RegistrationField) => (element: HTMLInputElement | null) => {
      inputs.current[field] = element;
    },
    send,
  };
}

export type PromoterRegistration = ReturnType<typeof usePromoterRegistration>;
