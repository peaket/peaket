'use client';
// 현장 수령 시간대(SCR-023, ADR-0646). 어느 공연의 어느 회차에, 몇 시부터 몇 시까지 물건을 내주는지 적는다.
// 팬은 이 가운데 하나를 골라 주문하고, 마지막 시간대가 끝나도 받지 않으면 다음 영업일에 환급된다.
import { useQuery } from '@tanstack/react-query';
import { useId, useRef } from 'react';
import { productionQuery } from '@/shared/api/queries/productions';
import { asyncReadOf, ErrorCard } from '@/shared/ui/Async';
import { emptyPickupSlot, PICKUP_SLOTS_MAX, withPickupEvent, type PickupSlotValue } from '../../model/pickup-slots';
import { kstText } from '../../model/product-live';
import { FieldError, FormSelect } from './product-fields';
import { ProductionsReadState, useAllProductions } from './productions-read';

export interface PickupSlotFieldsProps {
  slots: readonly PickupSlotValue[];
  /** 줄마다의 오류(key → 글) */
  errors: Readonly<Record<string, string>>;
  /** 시간대 전체의 오류 */
  error?: string;
  onChange: (slots: PickupSlotValue[]) => void;
}

export function PickupSlotFields({ slots, errors, error, onChange }: PickupSlotFieldsProps) {
  const read = useAllProductions();
  const prefix = useId();
  const added = useRef(0);
  const change = (key: string, next: PickupSlotValue) => onChange(slots.map((s) => (s.key === key ? next : s)));

  return (
    <fieldset className="col col-span-2" style={{ gap: 12 }} aria-describedby={error ? 'p-slots-h p-slots-e' : 'p-slots-h'}>
      <legend className="label" style={{ marginBottom: 6 }}>
        현장 수령 시간대 (게시할 때 필수)
      </legend>
      <p className="hint" id="p-slots-h">
        팬은 여기 적은 시간대 가운데 하나를 골라 주문합니다. 공연 당일 안에서 정하고, 회차가 여럿이면 회차마다 더해 주세요. 마지막 시간대가 끝날 때까지 받지 않은 주문은 다음 영업일에 취소하고 전액 환급합니다.
      </p>
      <ProductionsReadState read={read} />
      {read.isNone ? <span className="hint">등록한 공연이 없습니다. 공연을 먼저 등록해 주세요</span> : null}
      {slots.map((slot, i) => (
        <SlotRow
          key={slot.key}
          number={i + 1}
          slot={slot}
          error={errors[slot.key]}
          productions={read.productions}
          onChange={(next) => change(slot.key, next)}
          onRemove={() => onChange(slots.filter((s) => s.key !== slot.key))}
        />
      ))}
      <FieldError id="p-slots-e">{error}</FieldError>
      {slots.length < PICKUP_SLOTS_MAX ? (
        <button className="btn btn-outline btn-sm" type="button" style={{ alignSelf: 'flex-start' }} onClick={() => onChange([...slots, nextSlot(slots, `${prefix}${++added.current}`)])}>
          <i className="ic ic-plus" aria-hidden="true" />
          시간대 더하기
        </button>
      ) : (
        <span className="hint">시간대는 {PICKUP_SLOTS_MAX}개까지 둡니다</span>
      )}
    </fieldset>
  );
}

/** 새 줄은 앞줄의 공연을 이어받는다. 같은 공연의 다른 회차를 더하는 일이 가장 많다 */
function nextSlot(slots: readonly PickupSlotValue[], key: string): PickupSlotValue {
  const last = slots.at(-1);
  return { ...emptyPickupSlot(key), productionId: last?.productionId ?? '', productionTitle: last?.productionTitle ?? null };
}

interface SlotRowProps {
  number: number;
  slot: PickupSlotValue;
  error?: string;
  productions: readonly { productionId: string; title: string }[];
  onChange: (next: PickupSlotValue) => void;
  onRemove: () => void;
}

function SlotRow({ number, slot, error, productions, onChange, onRemove }: SlotRowProps) {
  const id = useId();
  const errorId = `${id}-e`;
  const isSavedMissing = slot.productionId !== '' && !productions.some((p) => p.productionId === slot.productionId);
  const invalid = error ? { 'aria-invalid': true as const, 'aria-describedby': errorId } : {};
  return (
    <div className="card-flat pad col" style={{ gap: 12 }} role="group" aria-label={`수령 시간대 ${number}`}>
      <div className="row between" style={{ gap: 8 }}>
        <span className="t-sm fw-b">시간대 {number}</span>
        {slot.hasOrders ? (
          <span className="badge">주문 있음</span>
        ) : (
          <button className="btn btn-ghost btn-sm" type="button" aria-label={`시간대 ${number} 지우기`} onClick={onRemove}>
            지우기
          </button>
        )}
      </div>
      <div className="grid grid-cols-2 gap-x-4 gap-y-3">
        <div className="field">
          <label className="label" htmlFor={`${id}-p`}>
            공연
          </label>
          <FormSelect id={`${id}-p`} value={slot.productionId} disabled={slot.hasOrders} {...invalid} onChange={(productionId) => onChange({ ...slot, productionId, productionTitle: null, eventId: '', event: null })}>
            <option value="">공연 고르기</option>
            {isSavedMissing ? <option value={slot.productionId}>{slot.productionTitle ?? '지금 연결된 공연'}</option> : null}
            {productions.map((p) => (
              <option key={p.productionId} value={p.productionId}>
                {p.title}
              </option>
            ))}
          </FormSelect>
        </div>
        <SlotEventField id={`${id}-v`} slot={slot} invalid={invalid} onChange={onChange} />
        <div className="field">
          <label className="label" htmlFor={`${id}-s`}>
            받기 시작(KST)
          </label>
          <input className="input" id={`${id}-s`} type="datetime-local" value={slot.startsAt} {...invalid} onChange={(e) => onChange({ ...slot, startsAt: e.target.value })} />
        </div>
        <div className="field">
          <label className="label" htmlFor={`${id}-t`}>
            받기 끝(KST)
          </label>
          <input className="input" id={`${id}-t`} type="datetime-local" value={slot.endsAt} {...invalid} onChange={(e) => onChange({ ...slot, endsAt: e.target.value })} />
        </div>
      </div>
      <label className="check-row">
        <input className="cb" type="checkbox" checked={slot.ticketHoldersOnly} onChange={(e) => onChange({ ...slot, ticketHoldersOnly: e.target.checked })} />
        그 회차 티켓을 가진 분만 고를 수 있습니다
      </label>
      {slot.hasOrders ? <span className="hint">이 시간대로 주문한 분이 있어 지우거나 줄일 수 없습니다. 더 일찍 열거나 더 늦게 닫을 수는 있습니다.</span> : null}
      <FieldError id={errorId}>{error}</FieldError>
    </div>
  );
}

function SlotEventField({ id, slot, invalid, onChange }: { id: string; slot: PickupSlotValue; invalid: { 'aria-invalid'?: true; 'aria-describedby'?: string }; onChange: SlotRowProps['onChange'] }) {
  const read = asyncReadOf(useQuery({ ...productionQuery(slot.productionId), enabled: slot.productionId !== '' }));
  const events = read.data?.events ?? [];
  const isSavedMissing = slot.eventId !== '' && !events.some((e) => e.eventId === slot.eventId);
  return (
    <div className="field">
      <label className="label" htmlFor={id}>
        회차
      </label>
      <FormSelect
        id={id}
        value={slot.eventId}
        disabled={slot.hasOrders}
        {...invalid}
        onChange={(eventId) => {
          const event = events.find((e) => e.eventId === eventId);
          onChange(withPickupEvent(slot, eventId, event ? { startsAt: event.startsAt, endsAt: event.endsAt } : null));
        }}
      >
        <option value="">{slot.productionId ? '회차 고르기' : '공연을 먼저 고르세요'}</option>
        {isSavedMissing ? <option value={slot.eventId}>지금 연결된 회차</option> : null}
        {events.map((e) => (
          <option key={e.eventId} value={e.eventId}>
            {kstText(e.startsAt)}
          </option>
        ))}
      </FormSelect>
      {slot.productionId && read.status === 'loading' ? <span className="hint">회차를 불러오는 중입니다</span> : null}
      {read.status === 'error' ? <ErrorCard title="회차를 불러오지 못했습니다" error={read.error} onRetry={read.reload} fallback="잠시 뒤 다시 불러와 주세요." /> : null}
    </div>
  );
}
