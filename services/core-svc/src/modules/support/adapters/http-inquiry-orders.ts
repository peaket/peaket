// F-04-15 관련 주문 확인: core-svc support → purchase-svc 내부 HTTP(architecture §3.2).
// 계정과 예매번호로 그 계정의 주문인지 묻고, 응답의 최소 칸(예매번호·회차·상태·매수)만 문의 화면의 주문 표시로 바꾼다.
// 404는 '이 계정의 주문이 아니다'라서 null이고, 그 밖의 실패·모양 오류는 던져 접수를 503 order-lookup-unavailable로 닫는다.
import { type ExternalHttpClient, ProblemError } from '@peaket/platform';
import type { InquiryOrders } from '../domain/ports.js';

const TIMEOUT_MS = 300;

const unavailable = () => new ProblemError({ type: 'order-lookup-unavailable', status: 503, title: '관련 주문을 확인할 수 없습니다' });

const STATUS_LABEL: Readonly<Record<string, string>> = {
  CREATED: '주문 생성',
  AUTHENTICATED: '결제 진행',
  ACCEPTED: '결제 확인 중',
  RESERVED: '좌석 확보',
  AWAITING_DEPOSIT: '입금 대기',
  APPROVED: '발권 중',
  UNKNOWN: '결제 결과 확인 중',
  CONFIRMED: '예매 확정',
  FAILED: '결제 실패',
  COMPENSATED: '보상 처리',
  PARTIALLY_REFUNDED: '부분 환불',
  REFUNDED: '환불 완료',
  EXPIRED: '주문 만료',
};

/** KST 'YYYY-MM-DD HH:mm'. 한국은 서머타임이 없어 UTC+9로 계산한다 */
function kstMinute(iso: string): string | null {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms + 9 * 60 * 60 * 1000).toISOString().slice(0, 16).replace('T', ' ');
}

interface LookupBody {
  orderId?: unknown;
  bookingNo?: unknown;
  eventId?: unknown;
  status?: unknown;
  itemCount?: unknown;
  eventTitle?: unknown;
  eventStartsAt?: unknown;
  tiers?: unknown;
}

interface TierBody {
  tierName?: unknown;
  quantity?: unknown;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function parsed(res: unknown): { orderId?: string; eventId?: string; bookingNo: string; status: string; itemCount: number; eventTitle?: string; eventStartsAt?: string; tiers?: { tierName: string; quantity: number }[] } {
  const b = res as LookupBody;
  if (
    typeof b.bookingNo !== 'string' ||
    typeof b.status !== 'string' ||
    typeof b.itemCount !== 'number' ||
    !Number.isSafeInteger(b.itemCount) ||
    b.itemCount < 0 ||
    (b.orderId !== undefined && typeof b.orderId !== 'string') ||
    (b.eventTitle !== undefined && typeof b.eventTitle !== 'string') ||
    (b.eventStartsAt !== undefined && typeof b.eventStartsAt !== 'string')
  ) {
    throw new Error('purchase-svc 주문 조회 모양이 다르다');
  }
  const tiers = Array.isArray(b.tiers)
    ? b.tiers.flatMap((raw) => {
        const t = raw as TierBody;
        return typeof t.tierName === 'string' && typeof t.quantity === 'number' && Number.isSafeInteger(t.quantity) && t.quantity > 0 ? [{ tierName: t.tierName, quantity: t.quantity }] : [];
      })
    : undefined;
  return {
    ...(typeof b.orderId === 'string' ? { orderId: b.orderId } : {}),
    // 회차는 묶어 답하기에만 쓴다. 모양이 달라도 접수를 막지 않는다
    ...(typeof b.eventId === 'string' && UUID.test(b.eventId) ? { eventId: b.eventId } : {}),
    bookingNo: b.bookingNo,
    status: b.status,
    itemCount: b.itemCount,
    ...(typeof b.eventTitle === 'string' && b.eventTitle.trim() !== '' ? { eventTitle: b.eventTitle.trim() } : {}),
    ...(typeof b.eventStartsAt === 'string' ? { eventStartsAt: b.eventStartsAt } : {}),
    ...(tiers && tiers.length > 0 ? { tiers } : {}),
  };
}

/** 공연명이 없으면 예매번호로 시작한다. 문의 화면은 orderRef를 따로 보여 주므로 중복이어도 표시가 비지 않는다. */
function summaryOf(b: ReturnType<typeof parsed>): string {
  const parts: string[] = [b.eventTitle ?? `예매번호 ${b.bookingNo}`];
  if (b.eventStartsAt) {
    const at = kstMinute(b.eventStartsAt);
    if (at) parts.push(at);
  }
  parts.push(b.tiers ? b.tiers.map((t) => `${t.tierName} ${t.quantity}매`).join(', ') : `${b.itemCount}매`);
  parts.push(STATUS_LABEL[b.status] ?? b.status);
  return parts.join(' · ');
}

/** 대소문자를 가리지 않는 키 → 요청에 온 글자 그대로의 번호들 */
function refsByKey(refs: readonly string[]): ReadonlyMap<string, readonly string[]> {
  const byKey = new Map<string, string[]>();
  for (const ref of refs) {
    const key = ref.toLowerCase();
    const list = byKey.get(key);
    if (list) list.push(ref);
    else byKey.set(key, [ref]);
  }
  return byKey;
}

/** 응답 한 줄이 가리키는 요청 번호들(예매번호와 주문 UUID 둘 다 본다) */
function requestedRefsOf(row: ReturnType<typeof parsed>, wanted: ReadonlyMap<string, readonly string[]>): ReadonlySet<string> {
  const byBookingNo = wanted.get(row.bookingNo.toLowerCase()) ?? [];
  const byOrderId = row.orderId === undefined ? [] : (wanted.get(row.orderId.toLowerCase()) ?? []);
  return new Set([...byBookingNo, ...byOrderId]);
}

export class HttpInquiryOrders implements InquiryOrders {
  constructor(
    private readonly client: Pick<ExternalHttpClient, 'request'>,
    private readonly internalToken?: string,
  ) {}

  private headers(json: boolean): Record<string, string> {
    return {
      ...(json ? { 'content-type': 'application/json' } : {}),
      ...(this.internalToken ? { 'x-peaket-internal-token': this.internalToken } : {}),
    };
  }

  async resolve(accountId: string, orderRef: string): Promise<{ summary: string; eventId?: string } | null> {
    let res: Response;
    try {
      res = await this.client.request({
        method: 'GET',
        path: '/internal/v1/orders/by-number/{orderRef}',
        params: { orderRef },
        query: { accountId },
        headers: this.headers(false),
        timeoutCapMs: TIMEOUT_MS,
      });
    } catch {
      throw unavailable();
    }
    // 남의 주문과 없는 주문은 purchase-svc가 같은 404로 답한다(있는지 알리지 않는다).
    if (res.status === 404) return null;
    if (res.status !== 200) throw unavailable();
    const body = await res.json().catch(() => {
      throw unavailable();
    });
    try {
      const order = parsed(body);
      return { summary: summaryOf(order), ...(order.eventId ? { eventId: order.eventId } : {}) };
    } catch {
      throw unavailable();
    }
  }

  /** 문의 목록 한 페이지의 예매번호·주문 UUID를 한 번의 내부 POST로 묻는다. 응답에 없는 번호는 결과에서 빠진다. */
  async resolveMany(accountId: string, orderRefs: readonly string[]): Promise<ReadonlyMap<string, { summary: string }>> {
    const refs = [...new Set(orderRefs)];
    if (refs.length === 0) return new Map();
    let res: Response;
    try {
      res = await this.client.request({
        method: 'POST',
        path: '/internal/v1/orders/summaries',
        headers: this.headers(true),
        body: JSON.stringify({ accountId, orderRefs: refs }),
        timeoutCapMs: TIMEOUT_MS,
      });
    } catch {
      throw unavailable();
    }
    if (res.status !== 200) throw unavailable();
    const body = (await res.json().catch(() => {
      throw unavailable();
    })) as { items?: unknown };
    if (!Array.isArray(body.items)) throw unavailable();
    // 문의의 orderRef는 예매번호(13자리)와 주문 UUID 둘 다 올 수 있다. 응답의 bookingNo·orderId 가운데
    // 요청한 값과 같은 키에 표시를 붙여, 주문 UUID로 접수한 문의도 요약이 빠지지 않게 한다.
    const wanted = refsByKey(refs);
    const out = new Map<string, { summary: string }>();
    try {
      for (const raw of body.items) {
        const row = parsed(raw);
        for (const ref of requestedRefsOf(row, wanted)) out.set(ref, { summary: summaryOf(row) });
      }
    } catch {
      throw unavailable();
    }
    return out;
  }
}
