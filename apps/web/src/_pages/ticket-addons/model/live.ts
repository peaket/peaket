// SCR-013 ③ / SCR-015 티켓 연동 부가 상품의 실제 화면 값(openapi getTicket·listShopProducts·listTicketAddons·createTicketAddon·createShopOrderPayment).
// 계약 대조(2026-12-02): 주문 경로 POST /v1/tickets/{ticketId}/addons는 있고 본문은 productId·quantity·options뿐이다.
// 수령 방식은 WALLET 고정이며, pickupSlotId·동의(consent)·금액은 주문 본문과 응답에 없다. 그래서 화면은 그 세 칸을
// '월렛 이용권·수령 시간대 없음·동의 없음' 안내로 보이고, 금액은 상품 목록 가격으로 미리 보인 뒤 결제창·서버 값을 최종으로 쓴다.
// 이 파일은 순수 함수만 둔다(node --test가 바로 불러 본다).
import type { Ticket, TicketAddon } from '@peaket/api-client/model';
import type { ProductOption, ProductView, ShopProductDetailView } from '../../../entities/product/model.ts';
import { dateTimeText, parseTime } from '../../../shared/lib/kst.ts';
import { firstParam, type SearchParams } from '../../../shared/lib/page-props.ts';

/** 계정당 한도가 없는 상품의 화면 수량 상한(서버는 본문 최소 1만 본다. 수량을 무한정 늘리는 UI를 막는다) */
export const MAX_ADDON_QUANTITY = 10;

/** 실제 티켓 ID 꼴(소문자 UUID, docs/data.md ticket.id). 목업 tkt-…는 미리보기 보드가 맡는다 */
const TICKET_ID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isTicketId(id: string): boolean {
  return TICKET_ID_SHAPE.test(id);
}

/** 티켓 요약(GET /v1/tickets/{ticketId})을 화면 값으로. 상품 목록을 읽으려면 eventId가 꼭 필요하다 */
export interface AddonTicketView {
  ticketId: string;
  eventId: string;
  title: string;
  /** '10/25(일) 18:00' */
  whenText?: string;
  seatLabel?: string;
  status?: string;
}

export function ticketViewOf(raw: Ticket, fallbackTicketId: string): AddonTicketView | undefined {
  if (!raw || !raw.eventId) return undefined;
  const starts = parseTime(raw.eventStartsAt);
  return {
    ticketId: raw.ticketId ?? fallbackTicketId,
    eventId: raw.eventId,
    title: raw.eventTitle ?? '공연',
    ...(starts !== undefined ? { whenText: dateTimeText(starts) } : {}),
    ...(raw.seatLabel ? { seatLabel: raw.seatLabel } : {}),
    ...(raw.status ? { status: raw.status } : {}),
  };
}

/** 상품 목록 한 줄(entities/product가 계약 응답에서 만든 값)에 계약 fulfillments를 더한 값 */
export interface AddonProductView extends ProductView {
  /** 계약 fulfillments. WALLET이 없으면 이 주문 경로(POST /v1/tickets/{ticketId}/addons)로 살 수 없다 */
  fulfillments: readonly string[];
}

/** entities/product의 목록 매핑(toProductView)에 이 화면이 보는 수령 방식(fulfillments)을 더한다 */
export function addonProductOf(base: ProductView | undefined, fulfillments: readonly string[]): AddonProductView | undefined {
  if (!base) return undefined;
  return { ...base, fulfillments: [...fulfillments] };
}

/** 이 화면에서 지금 주문할 수 있는 상품인가(월렛 발급·판매 중·재고·한도) */
export function canOrderAddon(p: AddonProductView): boolean {
  return p.fulfillments.includes('WALLET') && p.saleStatus === 'ON_SALE' && p.soldOut !== true && maxQuantityOf(p) > 0;
}

/** 고를 수 있는 최대 수량(계정당 한도·남은 수량·화면 상한 가운데 작은 값). 0이면 살 수 없다 */
export function maxQuantityOf(p: Pick<AddonProductView, 'perAccountLimit' | 'remainingQuantity'>): number {
  const limit = p.perAccountLimit ?? MAX_ADDON_QUANTITY;
  const stock = typeof p.remainingQuantity === 'number' ? p.remainingQuantity : MAX_ADDON_QUANTITY;
  const max = Math.min(limit, stock, MAX_ADDON_QUANTITY);
  return Number.isFinite(max) ? Math.max(0, Math.trunc(max)) : 0;
}

/** 수량을 1~max로 맞춘다. max가 0이면 0(살 수 없음) */
export function clampQuantity(quantity: number, max: number): number {
  if (max <= 0) return 0;
  const q = Number.isFinite(quantity) ? Math.trunc(quantity) : 1;
  return Math.min(Math.max(1, q), max);
}

/** 상품 가격 × 수량(원 단위 정수). 서버가 결제창을 열 때 다시 계산한다 */
export function addonTotalOf(price: number, quantity: number): number {
  if (!Number.isFinite(price) || price < 0) return 0;
  const q = Number.isFinite(quantity) ? Math.max(0, Math.trunc(quantity)) : 0;
  return Math.trunc(price) * q;
}

/** 이 주문 경로가 받는 수령·동의 값(계약 고정). pickupSlotId·consent가 본문에 없어 고를 칸을 만들지 않는다 */
export const ADDON_TERMS = [
  { key: 'fulfillment', label: '수령 방식', value: '월렛 이용권', note: '결제하면 이 티켓 아래에 이용권으로 표시됩니다' },
  { key: 'pickup', label: '수령 시간대', value: '없음', note: '현장에서 따로 받지 않고 티켓과 함께 발급됩니다' },
  { key: 'consent', label: '동의', value: '없음', note: '배송 정보를 판매자에게 제공하지 않습니다' },
] as const;

/* ---------- 이미 산 부가 상품(GET /v1/tickets/{ticketId}/addons) ---------- */

export type AddonTone = 'success' | 'warning' | 'danger' | 'neutral';

export interface PurchasedAddonView {
  itemId: string;
  productId: string;
  name: string;
  quantity: number;
  status: string;
  statusLabel: string;
  tone: AddonTone;
}

const ADDON_ITEM_STATUS: Record<string, { label: string; tone: AddonTone }> = {
  READY: { label: '사용 가능', tone: 'success' },
  LOCKED: { label: '입장 시작, 취소 불가', tone: 'neutral' },
  RETURN_REQUESTED: { label: '반품 요청', tone: 'warning' },
  RETURN_RECEIVED: { label: '반품 도착 확인 중', tone: 'warning' },
  DISPUTED: { label: '분쟁 확인 중', tone: 'warning' },
  CANCELLED: { label: '취소됨', tone: 'neutral' },
  REFUNDED: { label: '환급 완료', tone: 'neutral' },
};

export function purchasedAddonOf(a: TicketAddon): PurchasedAddonView | undefined {
  if (!a || !a.itemId || !a.productId || !a.name || typeof a.quantity !== 'number' || a.quantity < 0) return undefined;
  const status = String(a.status);
  const badge = ADDON_ITEM_STATUS[status] ?? { label: '상태 확인 중', tone: 'neutral' as AddonTone };
  return {
    itemId: a.itemId,
    productId: a.productId,
    name: a.name,
    quantity: Math.trunc(a.quantity),
    status,
    statusLabel: badge.label,
    tone: badge.tone,
  };
}

/* ---------- 주문 본문·멱등 키 ---------- */

export interface AddonOrderBody {
  productId: string;
  quantity: number;
  options?: Record<string, string>;
}

/** 계약 CreateTicketAddonBody와 같은 모양. 옵션이 없으면 칸 자체를 두지 않는다(서버 422 옵션 검사) */
export function addonOrderBodyOf(productId: string, quantity: number, options?: Readonly<Record<string, string>>): AddonOrderBody {
  const picked = options
    ? Object.fromEntries(Object.entries(options).filter(([name, value]) => name !== '' && value !== ''))
    : {};
  return {
    productId,
    quantity: Math.max(1, Number.isFinite(quantity) ? Math.trunc(quantity) : 1),
    ...(Object.keys(picked).length > 0 ? { options: picked } : {}),
  };
}

/** 같은 주문을 다시 보낼 때 같은 멱등 키를 쓰기 위한 본문 지문 */
export function addonOrderFingerprint(ticketId: string, body: AddonOrderBody): string {
  return JSON.stringify([ticketId, body.productId, body.quantity, body.options ?? {}]);
}

/** 상품 상세의 옵션 기본값(이름 → 첫 값). 옵션이 없으면 빈 객체 */
export function defaultOptionsOf(options: readonly ProductOption[] | undefined): Record<string, string> {
  return Object.fromEntries((options ?? []).map((o) => [o.label, o.defaultValue]));
}

/** 상세 응답의 옵션 이름·값을 그대로 주문 본문에 실을 수 있는가(빈 이름·값은 뺀다) */
export function orderOptionsOf(detail: ShopProductDetailView | undefined, chosen: Readonly<Record<string, string>>): Record<string, string> {
  if (!detail?.options?.length) return {};
  return Object.fromEntries(
    detail.options.flatMap((o) => {
      const value = chosen[o.label] ?? o.defaultValue;
      return value !== '' ? [[o.label, value] as const] : [];
    }),
  );
}

/* ---------- 주문 버튼을 막는 까닭 ---------- */

export type AddonDetailState = 'idle' | 'loading' | 'ready' | 'error';

export interface AddonOrderBlockState {
  routeAvailable: boolean;
  offline: boolean;
  selected: boolean;
  orderable: boolean;
  detail: AddonDetailState;
  quantity: number;
  maxQuantity: number;
  /** 이미 만든 주문의 결제를 진행 중인가 */
  active: boolean;
}

/**
 * 주문 버튼을 누를 수 없는 까닭(없으면 undefined).
 * 서버 주문 경로가 없으면(routeAvailable=false) 계약에 없는 API를 부르지 않고 버튼을 비활성한다.
 */
export function addonOrderBlockedReason(s: AddonOrderBlockState): string | undefined {
  if (!s.routeAvailable) return '지금은 부가 상품을 주문할 수 없습니다. 서버 주문 경로가 아직 연결되지 않았습니다';
  if (s.offline) return '오프라인입니다. 연결이 돌아오면 주문할 수 있습니다';
  if (s.active) return '진행 중인 결제를 먼저 마쳐 주세요';
  if (!s.selected) return '살 상품을 골라 주세요';
  if (!s.orderable) return '이 상품은 이 화면에서 주문할 수 없습니다. 월렛 이용권 상품만 살 수 있습니다';
  if (s.detail === 'idle' || s.detail === 'loading') return '상품 정보를 확인하고 있습니다';
  if (s.detail === 'error') return '상품 정보를 불러오지 못했습니다. 다시 시도해 주세요';
  if (s.maxQuantity <= 0) return '지금은 살 수 없는 상품입니다';
  if (!Number.isFinite(s.quantity) || s.quantity < 1) return '수량을 1개 이상 골라 주세요';
  if (s.quantity > s.maxQuantity) return `계정당 ${s.maxQuantity}개까지 살 수 있습니다`;
  return undefined;
}

/* ---------- 오류 → 화면 문구 ---------- */

export interface AddonProblem {
  status?: number;
  type?: string;
  traceId?: string;
  retryAfterSeconds?: number;
  offline?: boolean;
}

/** ApiError(또는 비슷한 모양)에서 화면이 쓰는 값만 꺼낸다(서버 title·detail은 쓰지 않는다) */
export function addonProblemOf(e: unknown): AddonProblem {
  const o = typeof e === 'object' && e !== null ? (e as { status?: unknown; type?: unknown; traceId?: unknown; retryAfter?: unknown; retryAfterSeconds?: unknown }) : {};
  const ra = typeof o.retryAfterSeconds === 'number' ? o.retryAfterSeconds : typeof o.retryAfter === 'string' ? Number(o.retryAfter) : Number.NaN;
  return {
    ...(typeof o.status === 'number' ? { status: o.status } : {}),
    ...(typeof o.type === 'string' && o.type !== '' ? { type: o.type.split('/').pop() ?? o.type } : {}),
    ...(typeof o.traceId === 'string' && o.traceId !== '' ? { traceId: o.traceId } : {}),
    ...(Number.isFinite(ra) && ra > 0 ? { retryAfterSeconds: ra } : {}),
  };
}

export type AddonLoadFailure =
  | { kind: 'login' }
  | { kind: 'forbidden' }
  | { kind: 'missing' }
  | { kind: 'offline' }
  | { kind: 'error'; text: string; traceId?: string };

/** 목록·티켓 읽기 실패 → 화면 갈래. 404는 없는 티켓과 남의 티켓을 가르지 않는다(같은 404) */
export function addonLoadFailureOf(e: unknown, offline = false): AddonLoadFailure {
  if (offline) return { kind: 'offline' };
  const p = addonProblemOf(e);
  if (p.status === 401) return { kind: 'login' };
  if (p.status === 403) return { kind: 'forbidden' };
  if (p.status === 404) return { kind: 'missing' };
  return {
    kind: 'error',
    text: '부가 상품을 불러오지 못했습니다. 잠시 뒤 다시 시도해 주세요',
    ...(p.traceId ? { traceId: p.traceId } : {}),
  };
}

export interface AddonNotice {
  text: string;
  tone: 'warning' | 'danger';
  traceId?: string;
  /** 로그인 화면으로 잇는다(401) */
  login?: boolean;
}

/** 주문·결제 시작 실패 → 화면 문구(409·422·503·5xx·오프라인) */
export function orderFailureText(p: AddonProblem, maxQuantity?: number | null): AddonNotice {
  if (p.offline) return { text: '오프라인입니다. 연결이 돌아오면 다시 시도해 주세요', tone: 'warning' };
  const trace = p.traceId ? { traceId: p.traceId } : {};
  switch (p.status) {
    case 401:
      return { text: '로그인이 필요합니다. 로그인한 뒤 다시 시도해 주세요', tone: 'warning', login: true };
    case 403:
      return { text: '티켓을 가진 분만 부가 상품을 살 수 있습니다', tone: 'warning' };
    case 404:
      return { text: '티켓을 찾을 수 없습니다. 마이 티켓에서 다시 확인해 주세요', tone: 'warning' };
    case 409:
      if (p.type === 'merch-sold-out') return { text: '방금 품절되었습니다. 다른 상품을 골라 주세요', tone: 'warning' };
      if (p.type === 'merch-order-in-progress')
        return { text: '같은 상품을 결제 준비 중인 주문이 있습니다. 주문 내역에서 이어서 확인해 주세요', tone: 'warning' };
      if (p.type === 'order-expired') return { text: '결제 시간이 끝나 주문이 취소되었습니다. 처음부터 다시 주문해 주세요', tone: 'warning' };
      if (p.type === 'payment-attempts-exceeded') return { text: '결제 시도 횟수를 넘었습니다. 처음부터 다시 주문해 주세요', tone: 'warning' };
      if (p.type === 'payment-already-accepted') return { text: '이미 결제가 접수된 주문입니다. 주문 내역에서 확인해 주세요', tone: 'warning' };
      return { text: '지금은 주문을 진행할 수 없습니다. 잠시 뒤 다시 시도해 주세요', tone: 'warning' };
    case 422:
      if (p.type === 'merch-product-unavailable') return { text: '지금은 살 수 없는 상품입니다. 상품 목록을 다시 확인해 주세요', tone: 'warning' };
      if (p.type === 'merch-options-invalid') return { text: '옵션을 다시 골라 주세요', tone: 'danger' };
      if (p.type === 'merch-quantity-limit-exceeded')
        return {
          text: typeof maxQuantity === 'number' && maxQuantity > 0 ? `계정당 ${maxQuantity}개까지 살 수 있습니다` : '구매 수량 한도를 넘었습니다',
          tone: 'warning',
        };
      if (p.type === 'consent-required' || p.type === 'consent-version-outdated') return { text: '동의 내용을 확인해 주세요', tone: 'warning' };
      if (p.type === 'pickup-slot-unavailable') return { text: '수령 시간대를 고를 수 없습니다. 다시 확인해 주세요', tone: 'warning' };
      return { text: '주문 내용을 다시 확인해 주세요', tone: 'danger' };
    case 429:
      return { text: '주문이 너무 잦습니다. 잠시 뒤 다시 시도해 주세요', tone: 'warning' };
    case 503:
      return { text: '지금은 주문을 받을 수 없습니다. 잠시 뒤 다시 시도해 주세요', tone: 'warning' };
    case 400:
      return { text: '주문 내용이 올바르지 않습니다. 다시 확인해 주세요', tone: 'danger' };
    default:
      if (p.status !== undefined && p.status >= 500) return { text: '주문을 마치지 못했습니다. 잠시 뒤 다시 시도해 주세요', tone: 'danger', ...trace };
      if (p.status === undefined) return { text: '연결이 끊겼습니다. 연결을 확인한 뒤 다시 시도해 주세요', tone: 'danger' };
      return { text: '주문을 진행하지 못했습니다. 잠시 뒤 다시 시도해 주세요', tone: 'danger', ...trace };
  }
}

/** 결제 시도 응답의 결제 금액(토스 amount·포트원 totalAmount) */
export function paymentAmountOf(a: { checkout?: { amount?: unknown; totalAmount?: unknown } } | null | undefined): number | undefined {
  const c = a?.checkout;
  for (const v of [c?.amount, c?.totalAmount]) {
    if (typeof v === 'number' && Number.isFinite(v) && v >= 0) return Math.trunc(v);
  }
  return undefined;
}

/* ---------- 미리보기 ---------- */

/** 주소의 ?state=가 미리보기 보드의 상태면 그 값, 없거나 모르는 값이면 undefined(실제 화면) */
export function addonPreviewStateOf<S extends string>(search: SearchParams, states: readonly S[]): S | undefined {
  const raw = firstParam(search, 'state');
  return raw !== undefined && (states as readonly string[]).includes(raw) ? (raw as S) : undefined;
}
