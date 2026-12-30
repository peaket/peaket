// 등급마다 일반 판매 좌석의 비율. 유보하기 창은 유보한 뒤의 비율을 같은 모양으로 미리 보인다.
import type { ReservedSeatTier } from '@peaket/api-client/model';
import { SALE_GUIDE_PERCENT } from '../model/sale-ratio';

const seats = (count: number): string => `${count.toLocaleString('ko-KR')}석`;

export interface TierRatiosProps {
  tiers: readonly ReservedSeatTier[];
}

export function TierRatios({ tiers }: TierRatiosProps) {
  const low = tiers.filter((t) => t.belowGuide);
  return (
    <div className="col" style={{ gap: 10 }}>
      <ul className="grid gap-3 md:grid-cols-3" aria-label="등급별 일반 판매 좌석">
        {tiers.map((t) => (
          <li className="card-flat pad col" key={t.tierId} style={{ gap: 2 }}>
            <span className="t-sm fw-b">{t.tierName}</span>
            <span className={t.belowGuide ? 'num tx-warning' : 'num'}>일반 판매 {t.salePercent}%</span>
            <span className="t-xs muted">
              {seats(t.totalSeats)} 가운데 {seats(t.reservedSeats)} 유보
            </span>
          </li>
        ))}
      </ul>
      {low.length === 0 ? null : (
        <div className="banner banner-warning" role="status">
          <div className="banner-body">
            {low.map((t) => t.tierName).join(', ')}의 일반 판매 좌석이 {SALE_GUIDE_PERCENT}%보다 적습니다. 팬이 살 수 있는 좌석이 적으면 실제로 파는 공연인지 의심받을 수 있습니다.
          </div>
        </div>
      )}
    </div>
  );
}
