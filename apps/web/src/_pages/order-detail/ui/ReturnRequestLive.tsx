'use client';
// SCR-055 실제 굿즈 반품 요청(POL-016 §1.4, openapi createShopOrderReturn, ADR-0628). 판단과 글은 model/return-request.ts가 만든다.
import { useId, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { createShopOrderReturn } from '@peaket/api-client/endpoints/shop';
import { Dialog } from '@peaket/ds/Dialog';
import { RadioGroup } from '@peaket/ds/RadioGroup';
import { webModalButtonClass } from '@peaket/ds/WebShell';
import { orderQuery } from '@/entities/order/browser';
import type { OrderFound } from '@/entities/order/found';
import { readFan } from '@/shared/api';
import { allowsChangeOfMind, EMPTY_PICKUP, isReturnRefused, pickupBody, pickupError, returnErrorText, returnQuote, sendBackText, type ReturnForm, type ReturnReason } from '../model/return-request';
import { PickupFields } from './PickupFields';

const won = (n: number): string => `₩${new Intl.NumberFormat('ko-KR').format(n)}`;

export interface ReturnRequestLiveProps {
  orderId: string;
  form: ReturnForm;
}

export function ReturnRequestLive({ orderId, form }: ReturnRequestLiveProps) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className="btn btn-outline btn-block md:inline-flex md:w-auto md:self-start" type="button" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        반품 요청
      </button>
      {open ? <ReturnDialog orderId={orderId} form={form} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

interface ReturnDialogProps extends ReturnRequestLiveProps {
  onClose(): void;
}

function ReturnDialog({ orderId, form, onClose }: ReturnDialogProps) {
  const client = useQueryClient();
  const ids = useId();
  const picksAll = form.wholeOnly || form.options.length === 1;
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set(picksAll ? form.options.map((o) => o.itemId) : []));
  const [reason, setReason] = useState<ReturnReason | ''>('');
  const [pickup, setPickup] = useState(EMPTY_PICKUP);
  const [isAgreed, setIsAgreed] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const key = useRef<string | null>(null);

  const canChangeMind = allowsChangeOfMind(form, picked);
  const chosen = reason === 'CHANGE_OF_MIND' && !canChangeMind ? '' : reason;
  const quote = chosen && picked.size > 0 ? returnQuote(form, picked, chosen) : null;

  const toggle = (itemId: string, isPicked: boolean) => {
    const next = new Set(picked);
    if (isPicked) next.add(itemId);
    else next.delete(itemId);
    setPicked(next);
  };

  async function submit() {
    if (picked.size === 0) return setError('반품할 상품을 골라 주세요');
    if (!chosen) return setError('반품 사유를 골라 주세요');
    const pickupProblem = form.needsPickup ? pickupError(pickup, isAgreed) : null;
    if (pickupProblem) return setError(pickupProblem);
    setBusy(true);
    setError('');
    key.current ??= crypto.randomUUID();
    const idempotencyKey = key.current;
    try {
      const detail = await readFan(() => createShopOrderReturn(orderId, { itemIds: [...picked], reason: chosen, ...(form.needsPickup ? pickupBody(pickup) : {}) }, { headers: { 'Idempotency-Key': idempotencyKey } }));
      const found: OrderFound = { kind: 'goods', detail };
      client.setQueryData<OrderFound>(orderQuery(orderId).queryKey, found);
      onClose();
    } catch (e) {
      if (isReturnRefused(e)) key.current = null;
      setError(returnErrorText(e));
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      dismissible={!busy}
      title="반품 요청"
      layout="auto"
      maxWidth={480}
      actions={
        <div className="col gap-2 md:flex-row-reverse md:flex-wrap md:items-center">
          <button className={webModalButtonClass('primary')} type="button" disabled={busy} aria-busy={busy || undefined} onClick={() => void submit()}>
            {busy ? '반품을 요청하고 있습니다' : '반품을 요청합니다'}
          </button>
          <button className={webModalButtonClass('ghost')} type="button" disabled={busy} onClick={onClose}>
            반품하지 않고 닫기
          </button>
        </div>
      }
    >
      <fieldset className="col" style={{ gap: 10 }}>
        <legend className="label" style={{ marginBottom: 8 }}>반품할 상품</legend>
        {form.options.map((o) => (
          <label key={o.itemId} className="check-row">
            <input className="cb" type="checkbox" checked={picked.has(o.itemId)} disabled={picksAll || busy} onChange={(e) => toggle(o.itemId, e.target.checked)} />
            {o.label}
          </label>
        ))}
        {form.wholeOnly ? <p className="t-xs muted">구매를 확정하기 전에는 주문 전체만 반품할 수 있습니다</p> : null}
      </fieldset>
      <RadioGroup
        name={`${ids}-why`}
        legend="사유"
        requiredMark
        disabled={busy}
        options={[
          { value: 'CHANGE_OF_MIND', label: '단순 변심', disabled: !canChangeMind, ...(canChangeMind ? {} : { description: '단순 변심으로 반품할 수 있는 때가 지났습니다' }) },
          { value: 'DEFECT_OR_MISMATCH', label: '상품 이상·설명과 다름' },
        ]}
        value={chosen}
        onValueChange={(v) => setReason(v as ReturnReason)}
      />
      {quote ? (
        <div className="card-flat col" style={{ gap: 4, padding: '12px 14px' }} role="status">
          <span className="eyebrow">환급 예상</span>
          <p className="t-sm fw-b">{quote.fee > 0 ? `반품 배송비 ${won(quote.fee)}을 빼고 ${won(quote.refund)}을 환급합니다` : `${won(quote.refund)}을 환급합니다`}</p>
          <p className="t-xs muted">판매자가 상품을 받아 확인한 뒤 3영업일 안에 환급합니다</p>
        </div>
      ) : null}
      <p className="t-sm">{sendBackText(form)}</p>
      {form.needsPickup ? <PickupFields value={pickup} onChange={setPickup} isAgreed={isAgreed} onAgree={setIsAgreed} disabled={busy} /> : null}
      {error ? (
        <p className="error-msg" role="alert">
          {error}
        </p>
      ) : null}
    </Dialog>
  );
}
