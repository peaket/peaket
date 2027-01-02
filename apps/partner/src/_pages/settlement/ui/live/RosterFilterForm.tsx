'use client';
// 예매자 명단 거르기: 예매번호 하나 찾기와 좌석 등급(d5 §6.10). 서버는 예매번호를 정확히 같은 것만 찾는다.
import { useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { seatmapQuery } from '@/shared/api/queries/productions';
import { isOrderId } from '../../model/roster-live';

export interface RosterFilter {
  orderId: string;
  /** 등급의 ID. 비었으면 전체 */
  tier: string;
}

export const NO_ROSTER_FILTER: RosterFilter = Object.freeze({ orderId: '', tier: '' });

interface Tier {
  tierId: string;
  name: string;
}
const NO_TIERS: readonly Tier[] = [];
const tiersOf = (layout: Record<string, unknown> | null): readonly Tier[] => (layout as { priceTiers?: Tier[] } | null)?.priceTiers ?? NO_TIERS;

export function RosterFilterForm({ productionId, onApply }: { productionId: string | null; onApply: (filter: RosterFilter) => void }) {
  const [orderId, setOrderId] = useState('');
  const [tier, setTier] = useState('');
  const [error, setError] = useState<string | null>(null);
  // 등급을 읽지 못해도 명단은 본다. 그때는 '전체 등급'만 남는다
  const { data: tiers = NO_TIERS } = useQuery({ ...seatmapQuery(productionId ?? ''), select: tiersOf, enabled: productionId !== null });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const typed = orderId.trim();
    if (typed !== '' && !isOrderId(typed)) return setError('아래 표의 예매번호를 빠짐없이 붙여 넣어 주세요');
    setError(null);
    onApply(typed === '' && tier === '' ? NO_ROSTER_FILTER : { orderId: typed, tier });
  };

  return (
    <form className="toolbar" role="search" aria-label="명단 거르기" style={{ alignItems: 'flex-end', gap: 12 }} onSubmit={submit}>
      <div className="field lg:w-[360px]">
        <label className="label" htmlFor="roster-order">
          예매번호
        </label>
        <input
          className={error ? 'input input-sm is-error' : 'input input-sm'}
          id="roster-order"
          type="search"
          autoComplete="off"
          value={orderId}
          onChange={(e) => setOrderId(e.target.value)}
          aria-invalid={error ? 'true' : undefined}
          aria-describedby={error ? 'roster-order-e' : undefined}
        />
        {error ? (
          <span className="error-msg" id="roster-order-e" role="alert">
            {error}
          </span>
        ) : null}
      </div>
      <div className="field lg:w-[180px]">
        <label className="label" htmlFor="roster-tier">
          좌석 등급
        </label>
        <div className="input-group input-group-sm">
          <select id="roster-tier" value={tier} onChange={(e) => setTier(e.target.value)}>
            <option value="">전체 등급</option>
            {tiers.map((t) => (
              <option key={t.tierId} value={t.tierId}>
                {t.name}
              </option>
            ))}
          </select>
          <i className="ic ic-chevron-down ic-16" aria-hidden="true" />
        </div>
      </div>
      <button className="btn btn-outline" type="submit">
        찾기
      </button>
    </form>
  );
}
