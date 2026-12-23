'use client';
// 부가 상품을 연결할 공연과 회차. 읽는 중·실패·없음을 칸마다 다르게 보이고 그 칸만 다시 읽는다(ADR-0520 결정 1).
// 이미 연결된 공연과 회차는 목록을 읽지 못해도 선택지로 남긴다. 회차는 하나뿐이어도 대신 고르지 않는다.
import { useEffect } from 'react';
import { listProductionEvents, listProductions, type PartnerProductDetail, type ProductionOption } from '@/shared/api/partner-live';
import { usePagedList } from '@/shared/lib/use-paged-list';
import { ErrorCard, useAsync } from '@/shared/ui/Async';
import { kstText } from '../../model/product-live';
import { FieldError, FormSelect, invalidProps } from './product-fields';

const RETRY_LATER = '잠시 뒤 다시 불러와 주세요.';

export interface LinkedEventFieldsProps {
  productionId: string;
  eventId: string;
  /** 고치는 상품에 저장된 연결(새 상품이면 null) */
  linked: Pick<PartnerProductDetail, 'linkedProductionId' | 'linkedProductionTitle' | 'linkedEventId'> | null;
  errors: { linkedProductionId?: string; linkedEventId?: string };
  onProduction: (productionId: string) => void;
  onEvent: (eventId: string) => void;
}

export function LinkedEventFields({ productionId, eventId, linked, errors, onProduction, onEvent }: LinkedEventFieldsProps) {
  const savedEventId = productionId === (linked?.linkedProductionId ?? '') ? (linked?.linkedEventId ?? null) : null;
  return (
    <>
      <ProductionField value={productionId} linked={linked} error={errors.linkedProductionId} onChange={onProduction} />
      <EventField productionId={productionId} value={eventId} savedEventId={savedEventId} error={errors.linkedEventId} onChange={onEvent} />
    </>
  );
}

function ProductionField({ value, linked, error, onChange }: { value: string; linked: LinkedEventFieldsProps['linked']; error?: string; onChange: (id: string) => void }) {
  const { list, reload, readMore } = usePagedList<ProductionOption, { items: ProductionOption[]; nextCursor: string | null }>({
    key: 'productions',
    start: () => listProductions,
    idOf: (p) => p.productionId,
  });
  const canReadOn = list.status === 'ready' && list.nextCursor !== null && list.more === 'idle';
  // 고르기 칸에는 [ 더 보기 ]를 둘 자리가 없어 끝까지 저절로 잇는다
  useEffect(() => {
    if (canReadOn) readMore();
  }, [canReadOn, readMore]);

  const productions = list.status === 'ready' ? list.items : [];
  const savedId = linked?.linkedProductionId;
  const isSavedMissing = savedId != null && !productions.some((p) => p.productionId === savedId);
  const isReading = list.status === 'loading' || canReadOn || (list.status === 'ready' && list.more === 'loading');
  const isPartial = list.status === 'ready' && list.more === 'failed';

  return (
    <div className="field">
      <label className="label" htmlFor="p-production">
        연결 공연 (필수)
      </label>
      <FormSelect id="p-production" value={value} onChange={onChange} {...invalidProps('p-production-e', error)}>
        <option value="">공연 고르기</option>
        {isSavedMissing ? <option value={savedId}>{linked?.linkedProductionTitle ?? '지금 연결된 공연'}</option> : null}
        {productions.map((p) => (
          <option key={p.productionId} value={p.productionId}>
            {p.title}
          </option>
        ))}
      </FormSelect>
      {isReading ? <span className="hint">공연을 불러오는 중입니다</span> : null}
      {list.status === 'ready' && list.nextCursor === null && productions.length === 0 ? <span className="hint">등록한 공연이 없습니다. 공연을 먼저 등록해 주세요</span> : null}
      {list.status === 'failed' ? <ErrorCard title="공연을 불러오지 못했습니다" error={list.error} onRetry={reload} fallback={RETRY_LATER} /> : null}
      {isPartial ? (
        <div className="row wrap" style={{ gap: 8 }}>
          <span className="t-sm tx-danger" role="alert">
            공연을 끝까지 불러오지 못했습니다
          </span>
          <button className="btn btn-outline btn-sm" type="button" onClick={readMore}>
            다시 불러오기
          </button>
        </div>
      ) : null}
      <FieldError id="p-production-e">{error}</FieldError>
    </div>
  );
}

interface EventFieldProps {
  productionId: string;
  value: string;
  /** 고른 공연에 이미 연결돼 있는 회차 */
  savedEventId: string | null;
  error?: string;
  onChange: (id: string) => void;
}

function EventField({ productionId, value, savedEventId, error, onChange }: EventFieldProps) {
  const read = useAsync(`events:${productionId}`, (signal) => (productionId ? listProductionEvents(productionId, signal) : Promise.resolve([])));
  const events = read.status === 'ready' ? read.data : [];
  const isSavedMissing = savedEventId !== null && !events.some((e) => e.eventId === savedEventId);
  return (
    <div className="field">
      <label className="label" htmlFor="p-event">
        연결 회차 (필수)
      </label>
      <FormSelect id="p-event" value={value} onChange={onChange} {...invalidProps('p-event-e', error)}>
        <option value="">{productionId ? '회차 고르기' : '공연을 먼저 고르세요'}</option>
        {isSavedMissing ? <option value={savedEventId}>지금 연결된 회차</option> : null}
        {events.map((e) => (
          <option key={e.eventId} value={e.eventId}>
            {kstText(e.startsAt)}
          </option>
        ))}
      </FormSelect>
      {productionId && read.status === 'loading' ? <span className="hint">회차를 불러오는 중입니다</span> : null}
      {productionId && read.status === 'ready' && events.length === 0 ? <span className="hint">이 공연에는 회차가 없습니다</span> : null}
      {read.status === 'error' ? <ErrorCard title="회차를 불러오지 못했습니다" error={read.error} onRetry={read.reload} fallback={RETRY_LATER} /> : null}
      <FieldError id="p-event-e">{error}</FieldError>
    </div>
  );
}
