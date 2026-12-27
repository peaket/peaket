'use client';
// SCR-044 회차 취소·연기 요청의 입력과 전송(d5 §6.12). 보내기 전에 확인 창을 거치고, 요청은 멱등 키를 싣는다.
import { useRef, useState } from 'react';
import { useAdminGate } from '@/features/admin-only';
import { newIdempotencyKey, requestEventCancellation, type EventCancellationKind, type PartnerHomeEvent } from '@/shared/api/partner-live';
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
  tone: 'ok' | 'bad';
  text: string;
}

type Attempt = { body: string; key: string };

const EMPTY_FORM: CancellationForm = { kind: 'POSTPONE', newStartsAtLocal: '', reason: '', evidenceRef: '', faultOpinion: 'NONE' };

/** 적은 내용은 회차를 바꿔도 남는다. rereadStatus는 지금 고른 회차의 요청 상태를 다시 읽는다 */
export function useCancellationRequest(current: PartnerHomeEvent | null, rereadStatus: () => void) {
  const [form, setForm] = useState<CancellationForm>(EMPTY_FORM);
  const [fieldError, setFieldError] = useState<FieldError | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<RequestNotice | null>(null);
  const attemptRef = useRef<Attempt | null>(null);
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

  const send = async () => {
    if (!current) return;
    const r = validateRequest(form, Date.parse(current.startsAt));
    if (!r.ok) {
      setConfirmOpen(false);
      setFieldError({ field: r.field, message: r.message });
      return;
    }
    // 회차가 다르면 본문이 같아도 다른 요청이다. 같은 키를 쓰면 서버가 앞 회차의 답을 돌려주거나 거절한다
    const bodyText = JSON.stringify([current.eventId, r.body]);
    const key = attemptRef.current?.body === bodyText ? attemptRef.current.key : newIdempotencyKey();
    attemptRef.current = { body: bodyText, key };
    setBusy(true);
    try {
      await requestEventCancellation(current.eventId, r.body, key);
      setConfirmOpen(false);
      setNotice({ tone: 'ok', text: '요청을 보냈습니다. PEAKET 운영자가 판정하면 상태가 바뀝니다.' });
      rereadStatus();
    } catch (e) {
      const mapped = errorOf(e as never);
      setConfirmOpen(false);
      noteRefusal(e);
      if (mapped.kind === 'date-invalid') setFieldError({ field: 'newStartsAt', message: mapped.text });
      setNotice({ tone: 'bad', text: mapped.text });
      if (mapped.kind === 'active') rereadStatus();
    } finally {
      setBusy(false);
    }
  };

  return {
    form,
    change: (patch: Partial<CancellationForm>) => setForm((before) => ({ ...before, ...patch })),
    fieldError,
    notice,
    /** 파트너 실무자라 요청할 수 없다(서버의 403으로 안 것도 든다, ADR-0508) */
    isMember,
    busy,
    confirmOpen,
    openConfirm,
    closeConfirm: () => setConfirmOpen(false),
    send,
  };
}
