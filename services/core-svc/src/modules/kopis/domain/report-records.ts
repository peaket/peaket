// 파트너사 화면이 읽는 전송 기록(SCR-065 [공연정보 전송], FR-054, ADR-0679). 읽기만 한다.
import { addDays, kstDayStartMs } from './kst-dates.js';
import type { KopisReportStatus } from './ports.js';

/** 전송 기록 한 줄과 그 회차의 공연 이름·시작 시각 */
export interface KopisReportRecord {
  reportDate: string;
  eventId: string;
  title: string;
  startsAt: Date;
  status: KopisReportStatus;
  attempts: number;
  sentAt: Date | null;
  lastError: string | null;
  payloadHash: string;
}

/** 목록의 자리. 최근 날부터, 같은 날은 회차 ID 큰 것부터 준다 */
export interface KopisReportCursor {
  reportDate: string;
  eventId: string;
}

export interface KopisReportRecords {
  /** 이 파트너사가 파는 회차의 기록. after 다음부터 최대 limit줄 */
  ofPromoter(q: { promoterId: string; after?: KopisReportCursor; limit: number }): Promise<KopisReportRecord[]>;
}

/** 하루치는 다음 날 안에 보낸다(ADR-0433 결정 5). 그 뒤에 보냈으면 밀린 것을 나중에 보낸 것이다 */
export function isSentLate(record: Pick<KopisReportRecord, 'reportDate' | 'sentAt'>): boolean {
  return record.sentAt !== null && record.sentAt.getTime() >= kstDayStartMs(addDays(record.reportDate, 2));
}

export function encodeReportCursor({ reportDate, eventId }: KopisReportCursor): string {
  return Buffer.from(`${reportDate}~${eventId}`, 'utf8').toString('base64url');
}

/** 모르는 모양이면 undefined다 */
export function decodeReportCursor(raw: string): KopisReportCursor | undefined {
  const m = /^(\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01]))~([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/.exec(Buffer.from(raw, 'base64url').toString('utf8'));
  // 2월 30일처럼 달력에 없는 날은 다른 날로 넘어간다
  return m && addDays(m[1]!, 0) === m[1] ? { reportDate: m[1]!, eventId: m[2]! } : undefined;
}
