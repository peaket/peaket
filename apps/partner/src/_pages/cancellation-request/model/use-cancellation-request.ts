'use client';
// SCR-044 회차 취소·연기 요청의 입력과 전송(d5 §6.12). 보내기 전에 확인 창을 거치고, 요청은 멱등 키를 싣는다.
import { useState } from 'react';
import { useAdminGate } from '@/features/admin-only';
import { requestEventCancellation, type EventCancellationKind, type PartnerHomeEvent } from '@/shared/api/partner-live';
import { isAnswerLost } from '@/shared/api/problem';
import { useAttemptKeys } from '@/shared/lib/use-attempt-keys';
import { useSending } from '@/shared/lib/use-sending';
import { errorOf, validateRequest, type FaultChoice, type RequestField } from './live';

export interface CancellationForm {
  kind: EventCancellationKind;
  /** 공연장 시각(KST) 벽시계 */
  newStartsAtLocal: string;
  reason: string;
  evidenceRef: string;
  faultOpinion: FaultChoice;
}

export interface FieldError {
  field: RequestField;
  message: string;
}

export interface RequestNotice {
  /** 이 결과가 나온 회차. 다른 회차를 고르면 보이지 않는다 */
  eventId: string;
  tone: 'ok' | 'bad';
  text: string;
}

const EMPTY_FORM: CancellationForm = { kind: 'POSTPONE', newStartsAtLocal: '', reason: '', evidenceRef: '', faultOpinion: 'NONE' };

/** 적은 내용은 회차를 바꿔도 남는다. rereadStatus는 지금 고른 회차의 요청 상태를 다시 읽는다 */
export function useCancellationRequest(current: PartnerHomeEvent | null, rereadStatus: () => void) {
  const [form, setForm] = useState<CancellationForm>(EMPTY_FORM);
  const [fieldError, setFieldError] = useState<FieldError | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [notice, setNotice] = useState<RequestNotice | null>(null);
  const { isSending, send: sendOnce } = useSending();
  const attempts = useAttemptKeys();
  const { isMember, noteRefusal } = useAdminGate();

  const openConfirm = () => {
    if (!current) {
      setFieldError({ field: 'round', message: '회차를 골라 주세요' });
      return;
    }
    const r = validateRequest(form, Date.parse(current.startsAt));
    if (!r.ok) {
      setFieldError({ field: r.field, message: r.message });
      return;
    }
    setFieldError(null);
    setNotice(null);
    setConfirmOpen(true);
  };

  const request = async () => {
    if (!current) return;
    const { eventId } = current;
    const r = validateRequest(form, Date.parse(current.startsAt));
    if (!r.ok) {
      setConfirmOpen(false);
      setFieldError({ field: r.field, message: r.message });
      return;
    }
    try {
      await attempts.send(eventId, JSON.stringify(r.body), (key) => requestEventCancellation(eventId, r.body, key));
      setConfirmOpen(false);
      setNotice({ eventId, tone: 'ok', text: '요청을 보냈습니다. PEAKET 운영자가 판정하면 상태가 바뀝니다.' });
      rereadStatus();
    } catch (e) {
      setConfirmOpen(false);
      if (isAnswerLost(e)) {
        setNotice({ eventId, tone: 'bad', text: '답을 받지 못했습니다. 이미 접수됐을 수 있으니 아래 요청 상태를 확인하고, 요청이 없으면 다시 보내 주세요.' });
        rereadStatus();
        return;
      }
      const mapped = errorOf(e as never);
      noteRefusal(e);
      if (mapped.kind === 'date-invalid') setFieldError({ field: 'newStartsAt', message: mapped.text });
      setNotice({ eventId, tone: 'bad', text: mapped.text });
      if (mapped.kind === 'active') rereadStatus();
    }
  };

  return {
    form,
    change: (patch: Partial<CancellationForm>) => setForm((before) => ({ ...before, ...patch })),
    fieldError,
    notice: notice?.eventId === current?.eventId ? notice : null,
    /** 파트너 실무자라 요청할 수 없다(서버의 403으로 안 것도 든다, ADR-0508) */
    isMember,
    busy: isSending,
    confirmOpen,
    openConfirm,
    closeConfirm: () => setConfirmOpen(false),
    send: () => sendOnce(request),
  };
}
