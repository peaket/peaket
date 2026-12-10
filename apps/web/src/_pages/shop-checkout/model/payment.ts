// 굿즈 결제의 값(SCR-015, openapi createShopOrderPayment·createShopOrderPaymentAcceptance·getShopOrderPaymentStatus, ADR-0299·0300).
// 결제창 복귀 주소(/shop/checkout/return?order=…&pg=…)의 값을 읽고, 결제 접수 본문과 폴링 상태를 정한다.
// 결제창 자체는 티켓 결제와 같은 공통 결제창(entities/payment)을 쓴다. 이 파일은 순수 함수만 둔다(node --test가 바로 불러 본다).

export type ShopPaymentMethod = 'CARD' | 'EASY_PAY' | 'TRANSFER' | 'VIRTUAL_ACCOUNT' | 'MOBILE';
export type ShopPg = 'TOSS' | 'PORTONE' | 'SIMULATOR';

export interface ShopTossCheckout {
  clientKey: string;
  customerKey: string;
  orderId: string;
  orderName: string;
  amount: number;
  successUrl: string;
  failUrl: string;
  escrowProducts?: readonly { id?: string; name?: string; code?: string; unitPrice?: number; quantity?: number }[];
}

export interface ShopPortoneCheckout {
  storeId: string;
  channelKey: string;
  paymentId: string;
  orderName: string;
  totalAmount: number;
  currency: string;
  redirectUrl: string;
  customer?: Record<string, string>;
  customData?: { orderId: string };
}

export interface ShopPaymentAttempt {
  attemptId: string;
  pg: ShopPg;
  switched?: boolean;
  allowedPayMethods?: ShopPaymentMethod[];
  depositDueAt?: string;
  checkout: ShopTossCheckout | ShopPortoneCheckout;
}

export type ShopAcceptBody =
  | { pg: 'TOSS' | 'SIMULATOR'; paymentKey: string; amount: number; attemptId?: string }
  | { pg: 'PORTONE'; paymentId: string; paymentToken: string; txId: string; attemptId?: string };

export type ShopReturnValues = { kind: 'success'; orderId: string; body: ShopAcceptBody } | { kind: 'fail'; orderId?: string; cancelled: boolean } | { kind: 'none' };

/** 결제창 복귀 주소를 읽는다. 주소의 `order`(우리가 넘긴 주문 ID)로 주문을 알고, 값이 모자라면 접수하지 않는다 */
export function parseShopReturn(search: string): ShopReturnValues {
  const q = new URLSearchParams(search);
  const orderId = q.get('order') ?? undefined;
  const code = q.get('code');
  // 결제사가 준 실패 글은 화면에 옮기지 않고 코드로만 가른다
  if (code) return { kind: 'fail', ...(orderId ? { orderId } : {}), cancelled: code === 'PAY_PROCESS_CANCELED' || code === 'PAY_PROCESS_ABORTED' || code === 'USER_CANCEL' };
  if (!orderId) return { kind: 'none' };
  const paymentKey = q.get('paymentKey');
  if (paymentKey) {
    const amount = Number(q.get('amount') ?? Number.NaN);
    if (!Number.isSafeInteger(amount)) return { kind: 'none' };
    return { kind: 'success', orderId, body: { pg: q.get('pg') === 'SIMULATOR' ? 'SIMULATOR' : 'TOSS', paymentKey, amount } };
  }
  const paymentId = q.get('paymentId');
  const paymentToken = q.get('paymentToken');
  const txId = q.get('txId');
  if (paymentId && paymentToken && txId) return { kind: 'success', orderId, body: { pg: 'PORTONE', paymentId, paymentToken, txId } };
  return { kind: 'none' };
}

/** 결제 접수 본문에 이 탭의 시도 ID를 싣는다(대체된 시도의 늦은 접수를 서버가 409로 막는다) */
export function acceptBodyOf(body: ShopAcceptBody, attemptId?: string): ShopAcceptBody {
  return attemptId ? ({ ...body, attemptId } as ShopAcceptBody) : body;
}

/** 주문 하나의 결제 접수 기록(멱등 키만 둔다. 결제사 값은 저장하지 않는다) */
export interface ShopAcceptRecord {
  key: string;
  at: number;
}

export const shopAcceptStorageKey = (orderId: string): string => `peaket.shop.accept.${orderId}`;
export const shopAttemptStorageKey = (orderId: string): string => `peaket.shop.attempt.${orderId}`;
export const shopOrderStorageKey = (orderId: string): string => `peaket.shop.order.${orderId}`;

export function writeShopAcceptRecord(s: Pick<Storage, 'setItem'>, orderId: string, r: ShopAcceptRecord): void {
  s.setItem(shopAcceptStorageKey(orderId), JSON.stringify(r));
}

export function readShopAcceptRecord(s: Pick<Storage, 'getItem'>, orderId: string): ShopAcceptRecord | null {
  try {
    const v = JSON.parse(s.getItem(shopAcceptStorageKey(orderId)) ?? 'null') as Partial<ShopAcceptRecord> | null;
    return v && typeof v.key === 'string' && v.key !== '' && typeof v.at === 'number' ? (v as ShopAcceptRecord) : null;
  } catch {
    return null;
  }
}

/** 주문을 만들었을 때 장바구니 줄과 묶음을 적어 둔다(결제 접수 뒤 그 줄을 장바구니에서 지운다) */
export interface ShopOrderRecord {
  groupId: string;
  lineIds: readonly string[];
  at: number;
}

export function writeShopOrderRecord(s: Pick<Storage, 'setItem'>, orderId: string, r: ShopOrderRecord): void {
  s.setItem(shopOrderStorageKey(orderId), JSON.stringify(r));
}

export function readShopOrderRecord(s: Pick<Storage, 'getItem'>, orderId: string): ShopOrderRecord | null {
  try {
    const v = JSON.parse(s.getItem(shopOrderStorageKey(orderId)) ?? 'null') as Partial<ShopOrderRecord> | null;
    return v && typeof v.groupId === 'string' && Array.isArray(v.lineIds) && v.lineIds.every((x) => typeof x === 'string') && typeof v.at === 'number'
      ? { groupId: v.groupId, lineIds: v.lineIds as string[], at: v.at }
      : null;
  } catch {
    return null;
  }
}

export type ShopPaymentStatusValue = 'ACCEPTED' | 'AWAITING_DEPOSIT' | 'PAID' | 'FAILED' | 'UNKNOWN';

export interface ShopPaymentStatusLike {
  status: ShopPaymentStatusValue;
  stockReservedUntil?: string | null;
  virtualAccount?: { bank?: string; accountNumber?: string; dueAt?: string };
  reason?: string;
  pg?: ShopPg;
}

/** 화면이 보이는 결제 결과 단계 */
export type ShopResultPhase = 'checking' | 'checkingLong' | 'paid' | 'awaitingDeposit' | 'failed' | 'unknown' | 'unknownLong' | 'notAccepted' | 'expired' | 'gone' | 'cancelled' | 'declined';

/** 더 묻지 않는 단계 */
export const SHOP_RESULT_FINISHED: ReadonlySet<ShopResultPhase> = new Set(['paid', 'awaitingDeposit', 'failed', 'notAccepted', 'expired', 'gone', 'cancelled', 'declined']);

/** 결제 상태 → 화면 단계. 1분이 지나면 '오래 걸림' 문구로 바꾼다 */
export function shopResultPhaseOf(status: ShopPaymentStatusValue, elapsedMs: number): ShopResultPhase {
  switch (status) {
    case 'PAID':
      return 'paid';
    case 'AWAITING_DEPOSIT':
      return 'awaitingDeposit';
    case 'FAILED':
      return 'failed';
    case 'ACCEPTED':
      return elapsedMs < 60_000 ? 'checking' : 'checkingLong';
    default:
      return elapsedMs < 60_000 ? 'unknown' : 'unknownLong';
  }
}

const LONG_POLL_LIMIT_MS = 10 * 60_000;

/** 접수부터 잰 시간과 화면 단계로 다음 조회까지의 시간(ms). 묻지 않으면 null */
export function nextShopPollMs(phase: ShopResultPhase, elapsedMs: number, visible: boolean, random: () => number = Math.random): number | null {
  if (SHOP_RESULT_FINISHED.has(phase)) return null;
  if (!visible || elapsedMs >= LONG_POLL_LIMIT_MS) return null;
  if (phase === 'checking' || phase === 'unknown') {
    if (elapsedMs < 30_000) return Math.round(800 + random() * 700);
    if (elapsedMs < 120_000) return 2_000;
  }
  return phase === 'checkingLong' || phase === 'unknownLong' ? 10_000 : 5_000;
}

export type ShopStatusOutcome = { kind: 'refresh' } | { kind: 'gone' } | { kind: 'notAccepted' } | { kind: 'expired' } | { kind: 'retry'; retryAfterSeconds?: number };

/** 결제 상태 조회 실패 → 다음 할 일(openapi getShopOrderPaymentStatus 응답표) */
export function shopStatusOutcome(e: { status?: number; type?: string; retryAfterSeconds?: number }): ShopStatusOutcome {
  if (e.status === 401) return { kind: 'refresh' };
  if (e.status === 404) return { kind: 'gone' };
  if (e.status === 409 && e.type === 'payment-not-accepted') return { kind: 'notAccepted' };
  if (e.status === 409 && e.type === 'order-expired') return { kind: 'expired' };
  return { ...(e.retryAfterSeconds !== undefined ? { retryAfterSeconds: e.retryAfterSeconds } : {}), kind: 'retry' };
}

/** 가상계좌 입금 안내 문구 '○○은행 123-45-678'(계좌가 없으면 undefined) */
export function virtualAccountText(a: ShopPaymentStatusLike['virtualAccount']): string | undefined {
  if (!a?.accountNumber) return undefined;
  return [a.bank, a.accountNumber].filter(Boolean).join(' ');
}

/** 폴링 결과가 더 묻지 않는 단계인가 */
export const shopResultFinished = (phase: ShopResultPhase): boolean => SHOP_RESULT_FINISHED.has(phase);

/** 결제창이 보이는 금액(서버가 정한 결제 금액). 토스·시뮬레이터는 amount, 포트원은 totalAmount */
export function paymentAmountOf(a: ShopPaymentAttempt): number | undefined {
  if (a.pg === 'PORTONE') {
    const v = (a.checkout as ShopPortoneCheckout).totalAmount;
    return typeof v === 'number' ? v : undefined;
  }
  const v = (a.checkout as ShopTossCheckout).amount;
  return typeof v === 'number' ? v : undefined;
}

/** 결제 접수 기록의 새 키. 주문 하나의 접수는 한 번이고, 새로고침해도 같은 키를 쓴다 */
export function shopAcceptKey(make: () => string, now = Date.now()): ShopAcceptRecord {
  return { key: make(), at: now };
}

