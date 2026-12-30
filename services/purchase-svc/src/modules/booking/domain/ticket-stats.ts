// 공연예술통합전산망 1일 전송이 읽는 표 수(F-07-16 G-1, ADR-0434 결정 2·6).
// payment-svc는 금액·건수만 알고, 표 수는 purchase-svc가 seat_sale·order_cancellation에서 센다.
// 응답은 회차 ID와 숫자만 싣는다(개인정보 없음).

/** 회차 하나의 그날 표 수 */
export interface DailyTicketCount {
  eventId: string;
  soldCount: number;
  refundedCount: number;
  /** 초대권이 만들어지거나 끝난 날에만 있다(ADR-0713). 유료 표 수에는 들지 않는다 */
  invitations?: InvitationCount;
}

/** 그날 만든 초대권 수와 거뒀거나 회차 취소로 끝난 초대권 수 */
export interface InvitationCount {
  readonly issued: number;
  readonly ended: number;
}

/** purchase DB 읽기 포트. 날짜는 KST YYYY-MM-DD다 */
export interface TicketStatsReader {
  /** 그날 승인된 주문의 seat_sale 행 수(eventId → 수) */
  sold(reportDate: string): Promise<ReadonlyMap<string, number>>;
  /** 그날 order_cancellation이 REFUNDED가 된 행 수(eventId → 수) */
  refunded(reportDate: string): Promise<ReadonlyMap<string, number>>;
  /** 그날 만들었거나 끝난 초대권이 있는 회차(eventId → 수) */
  invitations(reportDate: string): Promise<ReadonlyMap<string, InvitationCount>>;
}

/** KST 날짜 모양(YYYY-MM-DD)이고 실제 달력에 있는 날인가. 시각·시간대가 붙은 값은 받지 않는다 */
export function isKstDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number) as [number, number, number];
  const at = new Date(Date.UTC(y, m - 1, d));
  return at.getUTCFullYear() === y && at.getUTCMonth() === m - 1 && at.getUTCDate() === d;
}

/** KST 하루의 [시작, 끝)을 UTC Date로 바꾼다. 날짜 모양은 부르는 쪽이 이미 봤다 */
export function kstDayRange(reportDate: string): { from: Date; to: Date } {
  const from = Date.parse(`${reportDate}T00:00:00+09:00`);
  return { from: new Date(from), to: new Date(from + 24 * 60 * 60 * 1_000) };
}
