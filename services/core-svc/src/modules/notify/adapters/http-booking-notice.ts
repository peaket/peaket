// F-06-8 core-svc notify의 purchase-svc notice-view 클라이언트(notify §4.9.1, architecture §3.2).
// 내부 토큰을 붙이고 300ms [가정] 안에 답을 읽는다. 실패·모양 오류는 던져 intake가 재시도·보류한다.
import type { ExternalHttpClient } from '@peaket/platform';
import type { BookingNoticeReader, BookingNoticeView } from '../domain/fan-notify-ports.js';

const TIMEOUT_MS = 300;

const isStringOrNull = (v: unknown): v is string | null => v === null || typeof v === 'string';

const isItemCount = (i: { tierId?: unknown; count?: unknown } | null | undefined): boolean =>
  typeof i?.tierId === 'string' && typeof i.count === 'number' && Number.isSafeInteger(i.count) && i.count >= 0;

const isRefundFeeBand = (b: { daysLeft?: { gte?: unknown; lte?: unknown }; rate?: unknown } | null | undefined): boolean =>
  Number.isSafeInteger(b?.daysLeft?.gte) && Number.isSafeInteger(b?.daysLeft?.lte) && Number.isSafeInteger(b?.rate);

/** 금액·좌석 줄·공제율 구간은 없어도 되고, 있으면 모양이 맞아야 한다 */
const isNoticeView = (body: Partial<BookingNoticeView>): body is BookingNoticeView =>
  typeof body.status === 'string' &&
  typeof body.noticeAllowed === 'boolean' &&
  typeof body.eventId === 'string' &&
  Array.isArray(body.tierIds) &&
  isStringOrNull(body.bookingNo) &&
  isStringOrNull(body.phoneE164) &&
  (body.amount === undefined || Number.isSafeInteger(body.amount)) &&
  (body.items === undefined || (Array.isArray(body.items) && body.items.every(isItemCount))) &&
  (body.refundFees === undefined || (Array.isArray(body.refundFees) && body.refundFees.every(isRefundFeeBand)));

export class HttpBookingNoticeReader implements BookingNoticeReader {
  constructor(
    private readonly client: Pick<ExternalHttpClient, 'request'>,
    private readonly internalToken?: string,
  ) {}

  async get(orderId: string): Promise<BookingNoticeView | undefined> {
    const res = await this.client.request({
      method: 'GET',
      path: '/internal/v1/orders/{orderId}/notice-view',
      params: { orderId },
      headers: this.internalToken ? { 'x-peaket-internal-token': this.internalToken } : {},
      timeoutCapMs: TIMEOUT_MS,
    });
    if (res.status === 404) return undefined;
    if (!res.ok) throw new Error(`purchase-svc notice-view ${res.status}`);
    const body = (await res.json()) as Partial<BookingNoticeView>;
    if (!isNoticeView(body)) throw new Error('purchase-svc notice-view 모양이 다르다');
    return {
      bookingNo: body.bookingNo,
      status: body.status,
      noticeAllowed: body.noticeAllowed,
      phoneE164: body.phoneE164,
      eventId: body.eventId,
      tierIds: body.tierIds,
      ...(body.amount !== undefined ? { amount: body.amount } : {}),
      ...(body.items !== undefined ? { items: body.items } : {}),
      ...(body.refundFees !== undefined ? { refundFees: body.refundFees } : {}),
    };
  }

  /** 알림톡·문자에만 쓰는 번호 조회. 같은 notice-view를 한 번 더 읽는다(300ms) */
  async getPhone(orderId: string): Promise<string | null> {
    const view = await this.get(orderId);
    return view?.phoneE164 ?? null;
  }
}
