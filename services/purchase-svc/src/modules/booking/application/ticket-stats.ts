// 표 수 조회 유스케이스(R-T16 ⑮, F-07-16 G-1, ADR-0434 결정 6).
// 판매·환급 두 목록의 회차 합집합을 만들고 없는 숫자는 0으로 채운다. 날짜는 KST YYYY-MM-DD만 받는다.
import { isKstDate, type DailyTicketCount, type TicketStatsReader } from '../domain/ticket-stats.js';

export class GetDailyTicketCounts {
  constructor(private readonly d: { reader: TicketStatsReader }) {}

  /** @throws RangeError 날짜 모양이 틀림(INVALID_ARGUMENT) */
  async execute(input: { reportDate: string }): Promise<readonly DailyTicketCount[]> {
    if (!isKstDate(input.reportDate)) throw new RangeError('report_date는 KST YYYY-MM-DD여야 한다');
    const [sold, refunded] = await Promise.all([this.d.reader.sold(input.reportDate), this.d.reader.refunded(input.reportDate)]);
    const ids = new Set([...sold.keys(), ...refunded.keys()]);
    return [...ids]
      .sort((a, b) => a.localeCompare(b))
      .map((eventId) => ({
        eventId,
        soldCount: countOf(sold.get(eventId), 'soldCount'),
        refundedCount: countOf(refunded.get(eventId), 'refundedCount'),
      }));
  }
}

function countOf(value: number | undefined, field: string): number {
  const n = value ?? 0;
  if (!Number.isSafeInteger(n) || n < 0) throw new RangeError(`표 수가 범위를 벗어났다: ${field}`);
  return n;
}
