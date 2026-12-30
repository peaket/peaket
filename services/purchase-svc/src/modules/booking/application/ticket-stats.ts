// 표 수 조회 유스케이스(R-T16 ⑮, F-07-16 G-1, ADR-0434 결정 6).
// 판매·환급·초대권 세 목록의 회차 합집합을 만들고 없는 숫자는 0으로 채운다. 날짜는 KST YYYY-MM-DD만 받는다.
import { isKstDate, type DailyTicketCount, type InvitationCount, type TicketStatsReader } from '../domain/ticket-stats.js';

/**
 * 하루치 표 수를 회차별로 모은다.
 * 셋을 함께 읽는 이유: 한쪽에만 있는 회차(전부 환급된 회차, 초대권만 나간 회차)도 빠뜨리지 않기 위해서다.
 * 회차 ID 문자 순으로 정렬해 같은 날에는 늘 같은 차례로 답한다.
 */
export class GetDailyTicketCounts {
  constructor(private readonly d: { reader: TicketStatsReader }) {}

  /**
   * 날짜 모양을 먼저 본다(원천을 부르기 전에 잘못된 요청을 끝낸다).
   * @throws RangeError 날짜 모양이 틀림(INVALID_ARGUMENT)
   */
  async execute(input: { reportDate: string }): Promise<readonly DailyTicketCount[]> {
    if (!isKstDate(input.reportDate)) throw new RangeError('report_date는 KST YYYY-MM-DD여야 한다');
    const { reader } = this.d;
    const [sold, refunded, invitations] = await Promise.all([reader.sold(input.reportDate), reader.refunded(input.reportDate), reader.invitations(input.reportDate)]);
    const ids = new Set([...sold.keys(), ...refunded.keys(), ...invitations.keys()]);
    return [...ids]
      .sort((a, b) => a.localeCompare(b))
      .map((eventId) => ({
        eventId,
        soldCount: countOf(sold.get(eventId), 'soldCount'),
        refundedCount: countOf(refunded.get(eventId), 'refundedCount'),
        ...invitationsOf(invitations.get(eventId)),
      }));
  }
}

const invitationsOf = (count: InvitationCount | undefined): Pick<DailyTicketCount, 'invitations'> =>
  count ? { invitations: { issued: countOf(count.issued, 'invitationIssuedCount'), ended: countOf(count.ended, 'invitationEndedCount') } } : {};

/** 원천이 준 수를 확인한다. 없으면 0이고, 음수·소수·안전 범위 밖은 계약 위반이라 던진다 */
function countOf(value: number | undefined, field: string): number {
  const n = value ?? 0;
  if (!Number.isSafeInteger(n) || n < 0) throw new RangeError(`표 수가 범위를 벗어났다: ${field}`);
  return n;
}
