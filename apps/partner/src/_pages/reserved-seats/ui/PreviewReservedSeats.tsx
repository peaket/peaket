// SCR-075 미리보기: 목업 공연에서 비율과 목록의 모양만 보인다. 누를 수 있는 것은 실제 공연에만 있다.
import { requireProduction } from '@/entities/production';
import { EventContextHeader } from '@/widgets/event-context';
import { PREVIEW_BOARD } from '../model/preview';
import { ReservedSeatTable } from './ReservedSeatTable';
import { TierRatios } from './TierRatios';

export function PreviewReservedSeats({ id }: { id: string }) {
  return (
    <>
      <EventContextHeader production={requireProduction(id)} current="reserved-seats" />
      <section className="col" style={{ gap: 16 }} aria-labelledby="rs-h">
        <h2 className="t-lg" id="rs-h">
          유보석·초대권
        </h2>
        <TierRatios tiers={PREVIEW_BOARD.tiers} />
        <ReservedSeatTable seats={PREVIEW_BOARD.items} />
      </section>
    </>
  );
}
