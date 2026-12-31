'use client';
// SCR-075 실제 화면. 여기서는 공연을 읽고 회차를 고르기만 한다. 회차 하나의 일은 RoundReservedSeats가 한다.
import { useState } from 'react';
import { Select } from '@peaket/ds/Select';
import type { PartnerHomeEvent } from '@/shared/api/partner-live';
import { kstStamp } from '@/shared/lib/kst';
import { ErrorCard } from '@/shared/ui/Async';
import { LiveEventFrame, useProductionDetail } from '@/widgets/event-context';
import { RoundReservedSeats } from './RoundReservedSeats';

export interface LiveReservedSeatsProps {
  productionId: string;
  /** 주소의 ?round= 값 그대로 */
  round?: string;
}

export function LiveReservedSeats({ productionId, round }: LiveReservedSeatsProps) {
  const production = useProductionDetail(productionId);
  return (
    <LiveEventFrame productionId={productionId} production={production} current="reserved-seats" hasRetry={false}>
      {production.status === 'loading' ? <p className="t-sm muted">공연과 회차를 불러오는 중…</p> : null}
      {production.status === 'error' ? <ErrorCard title="공연과 회차를 불러오지 못했습니다" error={production.error} onRetry={production.reload} fallback="잠시 뒤 다시 불러와 주세요." /> : null}
      {production.status === 'ready' ? <ReservedSeats events={production.data.events} isApproved={production.data.hasApprovalHistory} round={round} /> : null}
    </LiveEventFrame>
  );
}

interface ReservedSeatsProps {
  events: readonly PartnerHomeEvent[];
  isApproved: boolean;
  round?: string;
}

function ReservedSeats({ events, isApproved, round }: ReservedSeatsProps) {
  const alive = events.filter((e) => e.status !== 'CANCELLED');
  // 승인 뒤 더해 아직 승인을 기다리는 회차는 좌석맵이 확정되지 않아 읽을 유보석이 없다
  const hasPending = alive.some((e) => e.pending);
  const rounds = alive.filter((e) => !e.pending).sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
  const [picked, setPicked] = useState(round);
  const current = rounds.find((r) => r.eventId === picked) ?? rounds[0];
  return (
    <section className="col" style={{ gap: 16 }} aria-labelledby="rs-h">
      <div className="col" style={{ gap: 4 }}>
        <h2 className="t-lg" id="rs-h">
          유보석·초대권
        </h2>
        <p className="t-sm muted">일반 판매에서 빼 둘 좌석을 회차마다 정합니다. 풀면 승인을 다시 받지 않고 바로 판매로 돌아갑니다.</p>
      </div>
      {!isApproved ? <p className="t-sm">판매 승인을 받으면 좌석을 유보할 수 있습니다.</p> : null}
      {isApproved && hasPending ? <p className="t-sm muted">승인을 기다리는 회차는 판매 승인을 받으면 여기에 나옵니다.</p> : null}
      {isApproved && current === undefined ? <p className="t-sm">유보할 수 있는 회차가 없습니다.</p> : null}
      {isApproved && current !== undefined ? (
        <>
          <Select id="rs-round" label="회차" fieldClassName="md:w-[260px]" value={current.eventId} onChange={(e) => setPicked(e.target.value)} options={rounds.map((r) => ({ value: r.eventId, label: kstStamp(r.startsAt) }))} />
          <RoundReservedSeats key={current.eventId} eventId={current.eventId} />
        </>
      ) : null}
    </section>
  );
}
