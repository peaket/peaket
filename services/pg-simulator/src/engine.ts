// 결제사 흉내 엔진. 토스페이먼츠의 승인 규칙을 메모리 상태로 흉내 낸다(docs/features/payment.md §2.1 'PG사별 기술 명세 대조').
// - 결제창 인증 뒤 10분 안에 승인하지 않으면 만료, 승인된 주문 ID는 다시 쓸 수 없다(DUPLICATED_ORDER_ID).
// - 같은 멱등키는 같은 응답(15일 보관), 처리 중이면 409, 같은 결제를 다른 키로 동시에 승인하면 400 ALREADY_PROCESSING_REQUEST.
// - 다른 본문에 같은 멱등키는 422 IDEMPOTENCY_KEY_REUSED(토스 문서에 없어 정함, 추천 적용 2026-11-02).
// - 시험이 넣는 장애(거절·처리 중·결제사 오류·응답 유실·한도 초과·지연)는 작업·주문 ID·횟수로 고른다(ADR-0029 결정 6).
import { randomBytes } from 'node:crypto';
import { DEFAULT_CONFIRM_LATENCY, latencySampler, seededRandom, type LatencySpec } from './latency.js';
import { correctDelivery, deliveryView, SimEscrow, type SimEscrowProduct, type SimShipment } from './escrow.js';
import { kstIso, systemClock, type SimClock } from './time.js';

/** 결제창 인증 뒤 승인 기한 10분(토스 규칙) */
export const CONFIRM_DEADLINE_MS = 10 * 60_000;
/** 토스 모양 경로의 멱등키 보관 15일(토스 규칙) */
export const IDEMPOTENCY_RETENTION_MS = 15 * 24 * 3_600_000;
/** 포트원 모양 경로의 멱등키 보관 3시간(payment §2.1 멱등키 규격, BUILD_ORDER HOT-140) */
export const PORTONE_IDEMPOTENCY_RETENTION_MS = 3 * 3_600_000;
export const ORDER_ID = /^[A-Za-z0-9_-]{6,64}$/;
/**
 * 매표소 단말기 결제의 결제 키 앞머리(ADR-0648). 뒤가 주문 ID다. 온라인 결제 키(tsim_·pay-)와 겹치지 않고,
 * 시작보다 그만두기가 먼저 와도 어느 주문을 닫는지 키만으로 안다
 */
export const ONSITE_KEY_PREFIX = 'onsite_';
/** 가상계좌 입금 기한 3일 [가정](시뮬레이터 고정 값) */
export const DEPOSIT_WINDOW_MS = 3 * 86_400_000;

/** 포트원 모양 경로가 엔진에 넘기는 값(토큰 대조, 멱등 보관 3시간, 취소 가능 금액 대조). 토스 모양 경로는 쓰지 않는다 */
export interface PortoneCallOptions {
  retentionMs: number;
  /** 승인: 이 토큰과 결제의 토큰이 달라야 400 INVALID_PAYMENT_TOKEN이다 */
  token?: string;
  /** 승인: 값이 있으면 결제의 결제 시도 ID와 같아야 한다(다르면 포트원 경로의 409 INFORMATION_MISMATCH) */
  txId?: string;
  /** 취소: 값이 있으면 남은 금액과 같아야 한다 */
  currentCancellableAmount?: number;
}

export const OPS = ['confirm', 'cancel', 'query', 'onsite-start', 'onsite-stop'] as const;
export type Op = (typeof OPS)[number];

export type FaultKind =
  | { kind: 'decline'; code: string; message?: string }
  | { kind: 'in-progress' }
  | { kind: 'throttle' }
  | { kind: 'pg-error'; applied: boolean }
  | { kind: 'drop'; applied: boolean }
  | { kind: 'delay'; ms: number };
export type Fault = { op: Op; orderId?: string; times?: number } & FaultKind;

export interface SimResponse {
  status: number;
  body?: unknown;
  /** 응답 없이 연결을 끊는다 */
  drop?: boolean;
}

type PaymentStatus = 'READY' | 'IN_PROGRESS' | 'WAITING_FOR_DEPOSIT' | 'DONE' | 'PARTIAL_CANCELED' | 'CANCELED' | 'ABORTED' | 'EXPIRED';

interface CancelRecord {
  cancelAmount: number;
  cancelReason: string;
  canceledAt: number;
  transactionKey: string;
}

interface Payment {
  paymentKey: string;
  orderId: string;
  orderName: string;
  amount: number;
  status: PaymentStatus;
  requestedAt: number;
  approvedAt?: number;
  balance: number;
  cancels: CancelRecord[];
  serial: number;
  lastTransactionKey?: string;
  /** 포트원 모양 결제의 결제 토큰과 결제 시도 ID(결제창 인증이 준다) */
  portoneToken?: string;
  txId?: string;
  /** 포트원 결제창이 받은 채널 키(답의 channel, BUILD_ORDER PRF-203) */
  channelKey?: string;
  /** 결제창에서 고른 결제 수단(없으면 카드) */
  method?: SimPayMethod;
  /** 결제창에서 고른 시험 카드. null이면 카드 정보가 없다(없으면 합성 카드) */
  testCard?: SimTestCard | null;
  /** 발급한 가상계좌(계좌번호는 합성 값이다) */
  virtualAccount?: { accountNumber: string; bankCode: string; dueAt: number };
  /** 입금 통보 대조값 */
  secret?: string;
  /** 구매자가 예치를 고른 상품(ADR-0632). 승인되면 거래가 열린다 */
  escrowProducts?: readonly SimEscrowProduct[];
  escrow?: SimEscrow;
  /** 매표소 단말기 결제(ADR-0648)만 있다. 단말기가 카드를 기다리는 동안 상태는 IN_PROGRESS다 */
  onsite?: { terminalId: string; lastDeclineCode?: string; lastDeclinedAt?: number };
}

/** 매표소 단말기 결제 시작의 값 */
export interface OnsiteStartCommand {
  paymentKey: string;
  orderId: string;
  amount: number;
  orderName: string;
  terminalId: string;
}

/** 시험이 정하는 카드 대기의 결과. amount를 주면 그 금액으로 승인한다(금액이 다른 승인을 만든다) */
export type OnsiteTap = { result: 'APPROVE'; amount?: number } | { result: 'DECLINE'; code?: string };

/** 시험이 고르는 결제 수단(BUILD_ORDER HOT-145) */
export const SIM_PAY_METHODS = ['카드', '계좌이체', '가상계좌'] as const;
export type SimPayMethod = (typeof SIM_PAY_METHODS)[number];

/** 시험이 고르는 카드(BUILD_ORDER HOT-145). 번호는 합성 값이다 */
export interface SimTestCard {
  number: string;
  /** null이면 발급사 칸을 뺀다(포트원 모양) */
  issuerCode?: string | null;
  cardType?: string;
  /** 포트원 모양의 bin. 없으면 번호의 앞 8자리, null이면 뺀다 */
  bin?: string | null;
}

/** 토스 모양 거래 목록의 한 줄(BUILD_ORDER HOT-153) */
interface TransactionRow {
  key: string;
  p: Payment;
  status: 'DONE' | 'PARTIAL_CANCELED' | 'CANCELED';
  amount: number;
  atMs: number;
}

interface IdemEntry {
  fingerprint: string;
  at: number;
  /** 없으면 처리 중 */
  response?: SimResponse;
}

interface ArmedFault {
  fault: Fault;
  remaining: number;
}

export interface WebhookEvent {
  paymentKey: string;
  /** 포트원 모양 결제의 결제 시도 ID(포트원 웹훅 본문의 transactionId) */
  txId?: string;
  headers: Record<string, string>;
  body: { eventType: 'PAYMENT_STATUS_CHANGED'; createdAt: string; data: unknown };
}

/** 대사 시험·측정이 넣는 결제 한 줄(BUILD_ORDER HOT-153). atMs는 그 상태가 된 시각이다 */
export interface SeedTransaction {
  paymentKey: string;
  orderId: string;
  amount: number;
  status: 'DONE' | 'PARTIAL_CANCELED' | 'CANCELED' | 'WAITING_FOR_DEPOSIT';
  atMs: number;
}

/** 토스 DEPOSIT_CALLBACK 본문 모양(docs/features/payment.md §2.1 '공식 문서 대조 결과') */
export interface DepositCallback {
  createdAt: string;
  secret: string;
  status: 'DONE' | 'WAITING_FOR_DEPOSIT' | 'CANCELED';
  transactionKey: string;
  orderId: string;
}

export interface EngineOptions {
  clock?: SimClock;
  sleep?: (ms: number) => Promise<void>;
  seed?: number;
  confirmLatency?: LatencySpec;
}

const err = (status: number, code: string, message: string): SimResponse => ({ status, body: { code, message } });
const APPROVED: ReadonlySet<PaymentStatus> = new Set(['DONE', 'PARTIAL_CANCELED', 'CANCELED']);
/** 결제창 인증이 받는 시험 결제 수단 */
export interface SimInstrument {
  method?: SimPayMethod;
  card?: SimTestCard | null;
}
const instrumentOf = (a: SimInstrument): Pick<Payment, 'method' | 'testCard'> => ({ ...(a.method === undefined ? {} : { method: a.method }), ...(a.card === undefined ? {} : { testCard: a.card }) });

type LostFault = Extract<FaultKind, { applied: boolean }>;
/** 결제사 오류·응답 유실: 실제로 처리됐든(applied) 아니든 부르는 쪽은 성공 답을 받지 못한다 */
const losesResponse = (fault: FaultKind | undefined): fault is LostFault => fault?.kind === 'pg-error' || fault?.kind === 'drop';
const lostResponse = (fault: LostFault): SimResponse => (fault.kind === 'drop' ? { status: 0, drop: true } : err(500, 'FAILED_INTERNAL_SYSTEM_PROCESSING', '결제사 내부 오류입니다'));
const delayMsOf = (fault: FaultKind | undefined): number => (fault?.kind === 'delay' ? fault.ms : 0);

interface ConfirmCommand {
  paymentKey: string;
  orderId: string;
  amount: number;
}

interface CancelCommand {
  cancelReason: string;
  cancelAmount?: number;
  refundAccount?: { bank: string; accountNumber: string; holderName: string };
}

/** 승인할 수 없는 결제의 답. 결제 상태 → 토큰·결제 시도 ID → 결제창 값 차례로 본다. 승인해도 되면 undefined */
function confirmRefusal(p: Payment, c: ConfirmCommand, portone: PortoneCallOptions | undefined): SimResponse | undefined {
  if (p.status === 'EXPIRED' || p.status === 'ABORTED') return err(400, 'NOT_FOUND_PAYMENT_SESSION', '결제 시간이 만료되어 결제 진행 데이터가 없습니다');
  if (p.status === 'IN_PROGRESS') return err(400, 'ALREADY_PROCESSING_REQUEST', '이미 처리 중인 요청입니다');
  if (APPROVED.has(p.status) || p.status === 'WAITING_FOR_DEPOSIT') return err(400, 'ALREADY_PROCESSED_PAYMENT', '이미 처리된 결제입니다');
  if (portone?.token !== undefined && p.portoneToken !== portone.token) return err(400, 'INVALID_PAYMENT_TOKEN', '결제 토큰이 올바르지 않습니다');
  if (portone?.txId !== undefined && p.txId !== portone.txId) return err(400, 'INVALID_REQUEST', '결제 시도 ID가 결제창 값과 다릅니다');
  if (p.orderId !== c.orderId || p.amount !== c.amount) return err(400, 'INVALID_REQUEST', '주문 ID나 금액이 결제창 값과 다릅니다');
  return undefined;
}

const canCancelAmount = (p: Payment, amount: number): boolean => Number.isSafeInteger(amount) && amount > 0 && amount <= p.balance;

/** 승인된 결제를 환불할 수 없는 까닭의 답. 결제 상태 → 환불 계좌 → 취소 가능 금액 차례로 본다. 환불해도 되면 undefined */
function refundRefusal(p: Payment, c: CancelCommand, portone: PortoneCallOptions | undefined): SimResponse | undefined {
  if (p.status !== 'DONE' && p.status !== 'PARTIAL_CANCELED') return err(403, 'NOT_CANCELABLE_PAYMENT', '취소할 수 없는 결제입니다');
  if (p.method === '가상계좌') {
    if (c.refundAccount === undefined) return err(400, 'INVALID_REQUEST', '가상계좌 환불에는 환불 계좌가 필요합니다');
    if (c.refundAccount.accountNumber.startsWith('000')) return err(400, 'INVALID_REFUND_ACCOUNT_NUMBER', '잘못된 환불 계좌번호입니다');
  }
  if (portone?.currentCancellableAmount !== undefined && portone.currentCancellableAmount !== p.balance) return err(409, 'CANCELLABLE_AMOUNT_CONSISTENCY_BROKEN', '취소 가능 금액이 맞지 않습니다');
  if (!canCancelAmount(p, c.cancelAmount ?? p.balance)) return err(400, 'NOT_CANCELABLE_AMOUNT', '취소할 수 없는 금액입니다');
  return undefined;
}

/** 다시 보내면 결과가 달라질 수 있어 멱등 기록에 남기지 않는 응답 */
const transient = (r: SimResponse) => r.drop === true || r.status >= 500 || r.status === 409 || r.status === 429 || (r.body as { code?: string } | undefined)?.code === 'ALREADY_PROCESSING_REQUEST';

export class PgSimulatorEngine {
  private readonly clock: SimClock;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly random: () => number;
  private readonly initialLatency: LatencySpec;
  private nextLatency: () => number;
  private payments = new Map<string, Payment>();
  private approvedByOrder = new Map<string, string>();
  private idem = new Map<string, IdemEntry>();
  private faults: ArmedFault[] = [];
  private events: WebhookEvent[] = [];
  private deposits: DepositCallback[] = [];
  private serial = 0;
  private transactionRows: { rows: TransactionRow[]; indexOf: Map<string, number> } | undefined;

  constructor(o: EngineOptions = {}) {
    this.clock = o.clock ?? systemClock;
    this.sleep = o.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.random = o.seed === undefined ? Math.random : seededRandom(o.seed);
    this.initialLatency = o.confirmLatency ?? DEFAULT_CONFIRM_LATENCY;
    this.nextLatency = latencySampler(this.initialLatency, this.random);
  }

  setLatency(spec: LatencySpec): void {
    this.nextLatency = latencySampler(spec, this.random);
  }

  /** 인증만 하고 승인되지 않은 결제의 세션이 끝난다(토스 '결제 시간 만료'와 같은 상태, 승인 전 장애의 해소를 시험한다, BUILD_ORDER HOT-358 리뷰 V4) */
  expireSession(paymentKey: string): boolean {
    const p = this.payments.get(paymentKey);
    if (!p || p.status !== 'READY') return false;
    p.status = 'EXPIRED';
    return true;
  }

  /** 장애를 넣는다. times를 생략하면 clearFaults·reset까지 계속 걸린다 */
  addFault(f: Fault): void {
    this.faults.push({ fault: f, remaining: f.times ?? Number.POSITIVE_INFINITY });
  }

  clearFaults(): void {
    this.faults = [];
  }

  reset(): void {
    this.transactionRows = undefined;
    this.payments.clear();
    this.approvedByOrder.clear();
    this.idem.clear();
    this.faults = [];
    this.events = [];
    this.deposits = [];
    this.nextLatency = latencySampler(this.initialLatency, this.random);
  }

  /** 구매자가 결제창에서 인증을 마친 것을 흉내 낸다. 성공 주소가 받을 값(paymentKey·orderId·amount)을 준다 */
  authenticate(a: { orderId: string; amount: number; orderName?: string; escrowProducts?: readonly SimEscrowProduct[] } & SimInstrument): SimResponse {
    if (!ORDER_ID.test(a.orderId) || !Number.isSafeInteger(a.amount) || a.amount <= 0) return err(400, 'INVALID_REQUEST', '주문 ID나 금액이 틀렸습니다');
    if (this.approvedByOrder.has(a.orderId)) return err(400, 'DUPLICATED_ORDER_ID', '이미 승인된 주문 ID입니다');
    const serial = ++this.serial;
    const paymentKey = `tsim_${serial.toString(36)}${randomBytes(9).toString('hex')}`;
    this.payments.set(paymentKey, {
      paymentKey,
      orderId: a.orderId,
      orderName: a.orderName ?? '시뮬레이터 주문',
      amount: a.amount,
      status: 'READY',
      requestedAt: this.clock.now(),
      balance: a.amount,
      cancels: [],
      serial,
      ...(a.escrowProducts === undefined ? {} : { escrowProducts: a.escrowProducts }),
      ...instrumentOf(a),
    });
    return { status: 200, body: { paymentKey, orderId: a.orderId, amount: a.amount } };
  }

  /** 포트원 모양 결제창 인증. 결제 ID는 pay-{주문 ID}이고 같은 주문을 다시 인증하면 앞 시도를 대체한다(성공은 한 번). 승인된 주문은 다시 인증할 수 없다 */
  authenticatePortone(a: { orderId: string; amount: number; orderName?: string; channelKey?: string } & SimInstrument): SimResponse {
    if (!ORDER_ID.test(a.orderId) || !Number.isSafeInteger(a.amount) || a.amount <= 0) return err(400, 'INVALID_REQUEST', '주문 ID나 금액이 틀렸습니다');
    if (this.approvedByOrder.has(a.orderId)) return err(400, 'DUPLICATED_ORDER_ID', '이미 승인된 주문 ID입니다');
    const paymentKey = `pay-${a.orderId}`;
    const portoneToken = `ptok_${randomBytes(16).toString('hex')}`;
    const txId = `tx_${randomBytes(9).toString('hex')}`;
    const serial = ++this.serial;
    this.payments.set(paymentKey, {
      paymentKey,
      orderId: a.orderId,
      orderName: a.orderName ?? '시뮬레이터 주문',
      amount: a.amount,
      status: 'READY',
      requestedAt: this.clock.now(),
      balance: a.amount,
      cancels: [],
      serial,
      portoneToken,
      txId,
      ...(a.channelKey === undefined ? {} : { channelKey: a.channelKey }),
      ...instrumentOf(a),
    });
    return { status: 200, body: { paymentId: paymentKey, paymentToken: portoneToken, txId, orderId: a.orderId, amount: a.amount } };
  }

  /**
   * 승인. 같은 멱등키의 같은 요청은 보관한 답을 다시 주고, 다른 본문이면 422다.
   * 승인 전에 결제 상태·토큰·결제창 값·주문 ID 재사용을 차례로 확인하고, 기다리는 동안 같은 주문이 먼저 승인됐는지 한 번 더 본다.
   */
  confirm(c: ConfirmCommand, idemKey?: string, portone?: PortoneCallOptions): Promise<SimResponse> {
    const fp = JSON.stringify(['confirm', c.paymentKey, c.orderId, c.amount, portone?.token ?? null, portone?.txId ?? null]);
    return this.idempotent('confirm', idemKey, fp, c.orderId, portone?.retentionMs ?? IDEMPOTENCY_RETENTION_MS, async (fault) => {
      const p = this.payments.get(c.paymentKey);
      if (!p) return { response: err(404, 'NOT_FOUND_PAYMENT', '결제를 찾을 수 없습니다') };
      this.expireIfDue(p);
      const refusal = confirmRefusal(p, c, portone);
      if (refusal) return { response: refusal };
      if (this.approvedByOrder.has(c.orderId)) return { response: err(400, 'DUPLICATED_ORDER_ID', '이미 승인된 주문 ID입니다') };

      p.status = 'IN_PROGRESS';
      await this.sleep(this.nextLatency() + delayMsOf(fault));
      if (this.payments.get(c.paymentKey) !== p) return { response: err(500, 'FAILED_INTERNAL_SYSTEM_PROCESSING', '시뮬레이터가 초기화되었습니다') };
      // 기다리는 동안 같은 주문의 다른 결제가 먼저 승인됐을 수 있다(주문 ID 재사용 금지)
      if (this.approvedByOrder.has(c.orderId)) {
        p.status = 'READY';
        return { response: err(400, 'DUPLICATED_ORDER_ID', '이미 승인된 주문 ID입니다') };
      }

      if (fault?.kind === 'decline') {
        this.setStatus(p, 'ABORTED');
        return { response: err(400, fault.code, fault.message ?? '결제사가 승인을 거절했습니다') };
      }
      if (losesResponse(fault) && !fault.applied) {
        p.status = 'READY';
        return { response: lostResponse(fault) };
      }
      if (p.method === '가상계좌') this.issueVirtualAccount(p);
      else this.approve(p);
      const ok: SimResponse = { status: 200, body: this.view(p) };
      return losesResponse(fault) ? { response: lostResponse(fault), store: ok } : { response: ok };
    });
  }

  /**
   * refundAccount는 가상계좌 환불 계좌다(토스 refundReceiveAccount, 포트원 refundAccount를 같은 모양으로 받는다). 저장하지 않고 멱등 대조 값에만 쓴다.
   * 입금된 가상계좌 결제를 계좌 없이 취소하면 업무 거절(INVALID_REQUEST), 계좌번호가 000으로 시작하면 계좌 거절(INVALID_REFUND_ACCOUNT_NUMBER)이다
   * (시험용 규칙 [가정], docs/features/payment.md §6 '가상계좌 환불 계좌 전달의 첫 구현', BUILD_ORDER GAT-090)
   */
  cancel(
    paymentKey: string,
    c: CancelCommand,
    idemKey?: string,
    portone?: PortoneCallOptions,
  ): Promise<SimResponse> {
    const account = c.refundAccount;
    const fp = JSON.stringify(['cancel', paymentKey, c.cancelReason, c.cancelAmount ?? null, portone?.currentCancellableAmount ?? null, account === undefined ? null : [account.bank, account.accountNumber, account.holderName]]);
    const orderId = this.payments.get(paymentKey)?.orderId;
    return this.idempotent('cancel', idemKey, fp, orderId, portone?.retentionMs ?? IDEMPOTENCY_RETENTION_MS, async (fault) => {
      const p = this.payments.get(paymentKey);
      if (!p) return { response: err(404, 'NOT_FOUND_PAYMENT', '결제를 찾을 수 없습니다') };
      if (!c.cancelReason || c.cancelReason.length > 200) return { response: err(400, 'INVALID_REQUEST', '취소 사유가 필요합니다') };
      if (p.status === 'CANCELED') return { response: err(400, 'ALREADY_CANCELED_PAYMENT', '이미 취소된 결제입니다') };
      if (p.status === 'WAITING_FOR_DEPOSIT') {
        // 입금 전 취소: 받은 돈이 없어 환불 없이 끝난다(BUILD_ORDER HOT-152)
        p.balance = 0;
        this.recordCancel(p, 0, c.cancelReason);
        this.setStatus(p, 'CANCELED');
        return { response: { status: 200, body: this.view(p) } };
      }
      const refusal = refundRefusal(p, c, portone);
      if (refusal) return { response: refusal };
      // 구매 확정 전의 예치 거래는 전액만 취소한다
      if (p.escrow && p.escrow.status !== 'CONFIRMED' && (c.cancelAmount ?? p.balance) !== p.balance) return { response: err(403, 'NOT_ALLOWED_PARTIAL_REFUND', '에스크로 주문은 부분 환불이 불가합니다') };

      await this.sleep(delayMsOf(fault));
      if (this.payments.get(paymentKey) !== p) return { response: err(500, 'FAILED_INTERNAL_SYSTEM_PROCESSING', '시뮬레이터가 초기화되었습니다') };
      // 기다리는 동안 다른 취소가 남은 금액을 줄였을 수 있다. 금액을 생략한 전액 취소는 그때 남은 금액 전부다
      if ((p.status as PaymentStatus) === 'CANCELED') return { response: err(400, 'ALREADY_CANCELED_PAYMENT', '이미 취소된 결제입니다') };
      const amount = c.cancelAmount ?? p.balance;
      if (!canCancelAmount(p, amount)) return { response: err(400, 'NOT_CANCELABLE_AMOUNT', '취소할 수 없는 금액입니다') };
      if (fault?.kind === 'decline') return { response: err(400, fault.code, fault.message ?? '결제사가 취소를 거절했습니다') };
      if (losesResponse(fault) && !fault.applied) return { response: lostResponse(fault) };
      p.balance -= amount;
      this.recordCancel(p, amount, c.cancelReason);
      this.setStatus(p, p.balance === 0 ? 'CANCELED' : 'PARTIAL_CANCELED');
      if (p.balance === 0 && p.escrow && p.escrow.status !== 'CONFIRMED') p.escrow.status = 'CANCELED';
      const ok: SimResponse = { status: 200, body: this.view(p) };
      return losesResponse(fault) ? { response: lostResponse(fault), store: ok } : { response: ok };
    });
  }

  query(paymentKey: string): Promise<SimResponse> {
    return this.read(this.payments.get(paymentKey));
  }

  /** 주문 ID로 조회. 승인된 결제가 있으면 그것을, 없으면 가장 나중에 만든 결제를 준다 */
  queryByOrder(orderId: string): Promise<SimResponse> {
    const approved = this.approvedByOrder.get(orderId);
    let p = approved ? this.payments.get(approved) : undefined;
    if (!p) for (const x of this.payments.values()) if (x.orderId === orderId) p = x;
    return this.read(p, orderId);
  }

  /** 불변식 검사기 기록 형식(docs/verification.md §2.5 `pg_charge`). 승인된 적 있는 결제만 */
  ledger(): Array<Record<string, unknown>> {
    return [...this.payments.values()]
      .filter((p) => p.approvedAt !== undefined)
      .map((p) => ({
        kind: 'pg_charge',
        pg: 'SIMULATOR',
        payment_ref: p.paymentKey,
        order_ref: p.orderId,
        amount: p.amount,
        status: p.status,
        approved_at: kstIso(p.approvedAt!),
        canceled_amount: p.amount - p.balance,
      }));
  }

  /**
   * 대사 시험·측정의 씨앗: 결제 줄을 바로 넣는다(결제창·승인을 거치지 않는다, BUILD_ORDER HOT-153).
   * DONE은 approvedAt = atMs, CANCELED·PARTIAL_CANCELED는 승인(atMs − 1초) 뒤 취소(atMs, 부분이면 절반)이고, WAITING_FOR_DEPOSIT은 가상계좌 입금 대기다.
   */
  seedTransactions(items: readonly SeedTransaction[]): number {
    for (const it of items) {
      const serial = ++this.serial;
      const base: Payment = { paymentKey: it.paymentKey, orderId: it.orderId, orderName: '씨앗 주문', amount: it.amount, status: 'READY', requestedAt: it.atMs, balance: it.amount, cancels: [], serial };
      if (it.status === 'DONE') {
        base.status = 'DONE';
        base.approvedAt = it.atMs;
      } else if (it.status === 'WAITING_FOR_DEPOSIT') {
        base.method = '가상계좌';
        base.status = 'WAITING_FOR_DEPOSIT';
        base.virtualAccount = { accountNumber: `562${String(serial).padStart(11, '0')}`, bankCode: '20', dueAt: it.atMs + DEPOSIT_WINDOW_MS };
      } else {
        base.status = it.status;
        base.approvedAt = it.atMs - 1_000;
        const cancelAmount = it.status === 'CANCELED' ? it.amount : Math.floor(it.amount / 2);
        base.balance = it.amount - cancelAmount;
        base.cancels = [{ cancelAmount, cancelReason: '씨앗 취소', canceledAt: it.atMs, transactionKey: this.transactionKey() }];
      }
      base.lastTransactionKey = this.transactionKey();
      this.payments.set(it.paymentKey, base);
      if (base.approvedAt !== undefined) this.approvedByOrder.set(it.orderId, it.paymentKey);
    }
    this.transactionRows = undefined;
    return items.length;
  }

  /** 토스 모양 거래 조회(GET /v1/transactions, BUILD_ORDER HOT-153): 승인과 취소가 거래마다 한 줄이고 시각 차례다. startDate·endDate는 KST다 */
  transactions(q: { startDate: string; endDate: string; startingAfter?: string; limit: number }): Array<Record<string, unknown>> {
    const fromMs = Date.parse(`${q.startDate}+09:00`);
    const toMs = Date.parse(`${q.endDate}+09:00`);
    const { rows, indexOf } = this.transactionIndex();
    const start = q.startingAfter === undefined ? 0 : (indexOf.get(q.startingAfter) ?? -1) + 1;
    const out: Array<Record<string, unknown>> = [];
    for (let i = start; i < rows.length && out.length < q.limit; i += 1) {
      const r = rows[i]!;
      if (r.atMs < fromMs || r.atMs >= toMs) continue;
      out.push({ mId: 'peaketsim', transactionKey: r.key, paymentKey: r.p.paymentKey, orderId: r.p.orderId, method: r.p.method ?? '카드', customerKey: null, useEscrow: false, receiptUrl: null, status: r.status, transactionAt: kstIso(r.atMs), currency: 'KRW', amount: r.amount });
    }
    return out;
  }

  /** 포트원 모양 결제 대용량 다건 조회(GET /payments-by-cursor, BUILD_ORDER HOT-153): 결제 한 건이 한 줄(최종 상태)이고 상태가 바뀐 시각이 범위 안인 건만 준다. items는 토스 모양 보기이고 경로가 포트원 모양으로 바꾼다. 커서는 줄 번호다 */
  portonePaymentsByCursor(q: { from: string; until: string; cursor?: string; size: number }): { items: Array<Record<string, unknown>>; cursor?: string } {
    const fromMs = Date.parse(q.from);
    const toMs = Date.parse(q.until);
    const changedAt = (p: Payment): number => p.cancels.at(-1)?.canceledAt ?? p.approvedAt ?? p.requestedAt;
    const matches = [...this.payments.values()].filter((p) => p.status !== 'READY' && p.status !== 'IN_PROGRESS' && changedAt(p) >= fromMs && changedAt(p) < toMs).sort((a, b) => changedAt(a) - changedAt(b) || a.serial - b.serial);
    const start = q.cursor === undefined ? 0 : Number(q.cursor);
    const page = matches.slice(start, start + q.size);
    const next = start + q.size;
    return { items: page.map((p) => ({ ...this.view(p), statusChangedAt: kstIso(changedAt(p)) })), ...(next < matches.length ? { cursor: String(next) } : {}) };
  }

  #escrowOf(match: (e: SimEscrow) => boolean): SimEscrow | undefined {
    for (const p of this.payments.values()) if (p.escrow && match(p.escrow)) return p.escrow;
    return undefined;
  }

  escrow(id: string): SimResponse {
    return this.#escrowOf((e) => e.id === id)?.view() ?? err(404, 'NOT_FOUND', '거래를 찾을 수 없습니다');
  }

  registerDelivery(productId: string, shipment: SimShipment): SimResponse {
    return this.#escrowOf((e) => e.products.some((p) => p.id === productId))?.register(productId, shipment, this.clock.now()) ?? err(404, 'NOT_FOUND', '상품을 찾을 수 없습니다');
  }

  /** shipment가 있으면 고치고, 없으면 읽는다 */
  delivery(id: string, shipment?: Partial<SimShipment>): SimResponse {
    const escrow = this.#escrowOf((e) => e.deliveries.some((d) => d.id === id));
    const d = escrow?.deliveries.find((x) => x.id === id);
    if (!escrow || !d) return err(404, 'NOT_FOUND', '배송을 찾을 수 없습니다');
    return shipment === undefined ? deliveryView(d) : correctDelivery(escrow, d, shipment, this.clock.now());
  }

  /** 시험이 정하는 일: 배송이 모두 끝남, 구매자의 확정·취소 신청 */
  controlEscrow(paymentKey: string, event: 'delivered' | 'confirmed' | 'cancel-requested'): SimResponse {
    const escrow = this.payments.get(paymentKey)?.escrow;
    if (!escrow) return err(404, 'NOT_FOUND', '거래를 찾을 수 없습니다');
    const now = this.clock.now();
    if (event === 'delivered') for (const d of escrow.deliveries) d.completedAt ??= now;
    else if (event === 'confirmed') Object.assign(escrow, { status: 'CONFIRMED', confirmedAt: now });
    else escrow.status = 'CANCEL_REQUESTED';
    return escrow.view();
  }

  /**
   * 매표소 단말기에 금액을 보낸다(ADR-0648). 결제 키로 멱등하다: 같은 본문을 다시 보내면 지금 상태를 답하고, 본문이 다르면 409다.
   * 그만둔 결제는 다시 열리지 않는다(늦게 도착한 시작이 카드를 받지 않게).
   */
  startOnsite(c: OnsiteStartCommand): Promise<SimResponse> {
    return this.idempotent('onsite-start', undefined, '', c.orderId, IDEMPOTENCY_RETENTION_MS, async (fault) => {
      await this.sleep(delayMsOf(fault));
      if (fault?.kind === 'decline') return { response: err(400, fault.code, fault.message ?? '단말기로 보내지 못했습니다') };
      if (losesResponse(fault) && !fault.applied) return { response: lostResponse(fault) };
      const response = this.openOnsite(c);
      return { response: losesResponse(fault) ? lostResponse(fault) : response };
    });
  }

  private openOnsite(c: OnsiteStartCommand): SimResponse {
    if (c.paymentKey !== `${ONSITE_KEY_PREFIX}${c.orderId}`) return err(400, 'INVALID_REQUEST', '결제 키가 주문 ID와 맞지 않습니다');
    const known = this.payments.get(c.paymentKey);
    if (known) {
      if (known.status === 'EXPIRED') return err(409, 'ONSITE_PAYMENT_CLOSED', '이미 그만둔 단말기 결제입니다');
      const isSame = known.orderId === c.orderId && known.amount === c.amount && known.orderName === c.orderName && known.onsite?.terminalId === c.terminalId;
      return isSame ? { status: 200, body: this.view(known) } : err(409, 'ONSITE_PAYMENT_CONFLICT', '같은 결제 키로 다른 요청을 보냈습니다');
    }
    if (this.approvedByOrder.has(c.orderId)) return err(400, 'DUPLICATED_ORDER_ID', '이미 승인된 주문 ID입니다');
    const p = this.newOnsitePayment(c, 'IN_PROGRESS');
    return { status: 200, body: this.view(p) };
  }

  /**
   * 단말기 결제를 닫는다. 닫힌 뒤에는 카드를 대도 승인되지 않는다. 이미 승인됐으면 409 ALREADY_APPROVED_PAYMENT이고 승인은 그대로다.
   * 모르는 키면 닫힌 결제를 남긴다(그만두기가 시작보다 먼저 도착해도 뒤에 온 시작을 거절한다)
   */
  stopOnsite(paymentKey: string): Promise<SimResponse> {
    const orderId = paymentKey.slice(ONSITE_KEY_PREFIX.length);
    return this.idempotent('onsite-stop', undefined, '', orderId, IDEMPOTENCY_RETENTION_MS, async (fault) => {
      await this.sleep(delayMsOf(fault));
      if (fault?.kind === 'decline') return { response: err(400, fault.code, fault.message ?? '단말기 결제를 닫지 못했습니다') };
      if (losesResponse(fault) && !fault.applied) return { response: lostResponse(fault) };
      const response = this.closeOnsite(paymentKey, orderId);
      return { response: losesResponse(fault) ? lostResponse(fault) : response };
    });
  }

  private closeOnsite(paymentKey: string, orderId: string): SimResponse {
    const known = this.payments.get(paymentKey);
    if (known && APPROVED.has(known.status)) return err(409, 'ALREADY_APPROVED_PAYMENT', '이미 승인된 결제입니다');
    if (known?.status === 'IN_PROGRESS') this.setStatus(known, 'EXPIRED');
    const closed = known ?? this.newOnsitePayment({ paymentKey, orderId, amount: 0, orderName: '시작 전에 그만둔 단말기 결제', terminalId: '' }, 'EXPIRED');
    return { status: 200, body: this.view(closed) };
  }

  private newOnsitePayment(c: OnsiteStartCommand, status: 'IN_PROGRESS' | 'EXPIRED'): Payment {
    const p: Payment = {
      paymentKey: c.paymentKey,
      orderId: c.orderId,
      orderName: c.orderName,
      amount: c.amount,
      status,
      requestedAt: this.clock.now(),
      balance: c.amount,
      cancels: [],
      serial: ++this.serial,
      onsite: { terminalId: c.terminalId },
    };
    this.payments.set(p.paymentKey, p);
    return p;
  }

  /** 단말기에서 카드를 기다리는 결제(보낸 차례). terminalId를 주면 그 단말기만 */
  onsiteWaiting(terminalId?: string): Array<Record<string, unknown>> {
    return [...this.payments.values()]
      .filter((p) => p.onsite !== undefined && p.status === 'IN_PROGRESS' && (terminalId === undefined || p.onsite.terminalId === terminalId))
      .map((p) => ({ paymentKey: p.paymentKey, orderId: p.orderId, orderName: p.orderName, amount: p.amount, terminalId: p.onsite!.terminalId, requestedAt: kstIso(p.requestedAt), lastDeclineCode: p.onsite!.lastDeclineCode ?? null }));
  }

  /** 관객이 단말기에 카드를 댄 것을 흉내 낸다. 거절은 결제를 끝내지 않는다(다른 카드를 댈 수 있다). 카드를 기다리지 않는 결제는 409다 */
  tapOnsite(paymentKey: string, tap: OnsiteTap): SimResponse {
    const p = this.payments.get(paymentKey);
    if (!p?.onsite) return err(404, 'NOT_FOUND_PAYMENT', '결제를 찾을 수 없습니다');
    if (p.status !== 'IN_PROGRESS') return err(409, 'NOT_WAITING_FOR_CARD', '단말기가 카드를 기다리지 않는 결제입니다');
    if (tap.result === 'DECLINE') {
      p.onsite.lastDeclineCode = tap.code ?? 'REJECT_CARD_PAYMENT';
      p.onsite.lastDeclinedAt = this.clock.now();
      return { status: 200, body: this.view(p) };
    }
    if (tap.amount !== undefined) p.amount = tap.amount;
    this.approve(p);
    return { status: 200, body: this.view(p) };
  }

  /** 입금을 기다리는 가상계좌 결제(만든 차례). 사람이 입금을 흉내 낼 때 고른다 */
  depositsWaiting(): Array<Record<string, unknown>> {
    return [...this.payments.values()]
      .filter((p) => p.status === 'WAITING_FOR_DEPOSIT')
      .map((p) => ({ paymentKey: p.paymentKey, orderId: p.orderId, orderName: p.orderName, amount: p.amount, bankCode: p.virtualAccount?.bankCode ?? null, accountNumber: p.virtualAccount?.accountNumber ?? null }));
  }

  /** 입금을 흉내 낸다: 입금 대기면 DONE으로 바꾸고 입금 통보 본문을 쌓는다. 없는 결제는 404, 입금 대기가 아니면 400이다 */
  deposit(paymentKey: string): SimResponse {
    const p = this.payments.get(paymentKey);
    if (!p) return err(404, 'NOT_FOUND_PAYMENT', '결제를 찾을 수 없습니다');
    if (p.status !== 'WAITING_FOR_DEPOSIT') return err(400, 'NOT_WAITING_FOR_DEPOSIT', '입금 대기 결제가 아닙니다');
    this.approve(p);
    this.deposits.push({ createdAt: kstIso(this.clock.now()), secret: p.secret!, status: 'DONE', transactionKey: p.lastTransactionKey!, orderId: p.orderId });
    return { status: 200, body: this.view(p) };
  }

  /** 입금 오류를 흉내 낸다: 입금 완료를 입금 대기로 되돌리고(승인 시각·승인 표시를 지운다) 입금 통보 본문(WAITING_FOR_DEPOSIT)을 쌓는다. dueDate를 주면 새 기한이다. 없는 결제는 404, 입금 완료 가상계좌가 아니면 400이다(BUILD_ORDER HOT-152) */
  reverseDeposit(paymentKey: string, o: { dueDate?: string } = {}): SimResponse {
    const p = this.payments.get(paymentKey);
    if (!p) return err(404, 'NOT_FOUND_PAYMENT', '결제를 찾을 수 없습니다');
    if (p.status !== 'DONE' || p.virtualAccount === undefined) return err(400, 'NOT_DEPOSITED', '입금 완료된 가상계좌 결제가 아닙니다');
    const due = o.dueDate === undefined ? Number.NaN : Date.parse(o.dueDate);
    if (!Number.isNaN(due)) p.virtualAccount.dueAt = due;
    delete p.approvedAt;
    this.approvedByOrder.delete(p.orderId);
    p.lastTransactionKey = this.transactionKey();
    this.setStatus(p, 'WAITING_FOR_DEPOSIT');
    this.deposits.push({ createdAt: kstIso(this.clock.now()), secret: p.secret!, status: 'WAITING_FOR_DEPOSIT', transactionKey: p.lastTransactionKey, orderId: p.orderId });
    return { status: 200, body: this.view(p) };
  }

  /** 결제사 쪽 입금 만료를 흉내 낸다. 토스는 기한이 지나도 상태가 그대로이므로(payment §6) 시험이 부를 때만 바뀐다. 입금 통보는 없다 */
  expireDeposit(paymentKey: string): SimResponse {
    const p = this.payments.get(paymentKey);
    if (!p) return err(404, 'NOT_FOUND_PAYMENT', '결제를 찾을 수 없습니다');
    if (p.status !== 'WAITING_FOR_DEPOSIT') return err(400, 'NOT_WAITING_FOR_DEPOSIT', '입금 대기 결제가 아닙니다');
    this.setStatus(p, 'EXPIRED');
    return { status: 200, body: this.view(p) };
  }

  /** 입금 통보 본문(DEPOSIT_CALLBACK). 시험이 받아 웹훅 경로로 보낸다 */
  depositCallbacks(orderId?: string): DepositCallback[] {
    return this.deposits.filter((d) => orderId === undefined || d.orderId === orderId);
  }

  webhooks(paymentKey?: string): WebhookEvent[] {
    return this.events.filter((e) => paymentKey === undefined || e.paymentKey === paymentKey);
  }

  private read(p: Payment | undefined, orderId?: string): Promise<SimResponse> {
    return this.idempotent('query', undefined, '', p?.orderId ?? orderId, IDEMPOTENCY_RETENTION_MS, async (fault) => {
      await this.sleep(delayMsOf(fault));
      if (fault?.kind === 'decline') return { response: err(400, fault.code, fault.message ?? '결제사가 조회를 거절했습니다') };
      if (losesResponse(fault)) return { response: lostResponse(fault) };
      if (!p || this.payments.get(p.paymentKey) !== p) return { response: err(404, 'NOT_FOUND_PAYMENT', '결제를 찾을 수 없습니다') };
      this.expireIfDue(p);
      return { response: { status: 200, body: this.view(p) } };
    });
  }

  /**
   * 멱등 처리의 공통 길. 보관 기간이 지난 기록은 꺼낼 때 지우고, 같은 키·같은 본문이면 보관한 답을 준다.
   * 응답 유실·5xx·409·429·ALREADY_PROCESSING_REQUEST는 보관하지 않는다(transient). 처리는 끝난 장애면 성공 답을 보관한다.
   */
  private async idempotent(
    op: Op,
    idemKey: string | undefined,
    fingerprint: string,
    orderId: string | undefined,
    retentionMs: number,
    run: (fault: FaultKind | undefined) => Promise<{ response: SimResponse; store?: SimResponse }>,
  ): Promise<SimResponse> {
    const now = this.clock.now();
    const slot = idemKey === undefined ? undefined : `${op}:${idemKey}`;
    if (slot) {
      // 보관 기간이 지난 기록은 꺼낼 때 지운다(요청마다 전부 훑지 않는다)
      const found = this.idem.get(slot);
      if (found?.response && now - found.at > retentionMs) this.idem.delete(slot);
      const e = this.idem.get(slot);
      if (e && e.fingerprint !== fingerprint) return err(422, 'IDEMPOTENCY_KEY_REUSED', '같은 멱등키로 다른 요청을 보냈습니다');
      if (e && !e.response) return err(409, 'IDEMPOTENT_REQUEST_PROCESSING', '같은 멱등키의 요청을 처리하고 있습니다');
      if (e?.response) return e.response;
    }
    const fault = this.takeFault(op, orderId);
    if (fault?.kind === 'throttle') return err(429, 'TOO_MANY_REQUESTS', '요청이 너무 많습니다');
    if (fault?.kind === 'in-progress') return err(409, 'IDEMPOTENT_REQUEST_PROCESSING', '같은 요청을 처리하고 있습니다');
    if (slot) this.idem.set(slot, { fingerprint, at: now });
    try {
      const r = await run(fault);
      const keep = r.store ?? (transient(r.response) ? undefined : r.response);
      if (slot) {
        if (keep) this.idem.set(slot, { fingerprint, at: this.clock.now(), response: keep });
        else this.idem.delete(slot);
      }
      return r.response;
    } catch (e) {
      if (slot) this.idem.delete(slot);
      throw e;
    }
  }

  /** op와 주문 ID가 맞는 첫 장애를 꺼내 횟수를 하나 줄인다. 횟수를 다 쓰면 목록에서 지운다 */
  private takeFault(op: Op, orderId: string | undefined): FaultKind | undefined {
    const i = this.faults.findIndex((a) => a.fault.op === op && (a.fault.orderId === undefined || a.fault.orderId === orderId) && a.remaining > 0);
    if (i < 0) return undefined;
    const armed = this.faults[i]!;
    armed.remaining -= 1;
    if (armed.remaining <= 0) this.faults.splice(i, 1);
    return armed.fault;
  }

  /** 승인 기한(10분)이 지난 READY 결제를 EXPIRED로 바꾼다 */
  private expireIfDue(p: Payment): void {
    if (p.status === 'READY' && this.clock.now() - p.requestedAt > CONFIRM_DEADLINE_MS) this.setStatus(p, 'EXPIRED');
  }

  /** 가상계좌를 발급해 입금 대기로 둔다(계좌번호·secret은 합성 값이다) */
  private issueVirtualAccount(p: Payment): void {
    const now = this.clock.now();
    p.virtualAccount = { accountNumber: `562${String(p.serial).padStart(11, '0')}`, bankCode: '20', dueAt: now + DEPOSIT_WINDOW_MS };
    p.secret = `ps_${randomBytes(12).toString('hex')}`;
    p.lastTransactionKey = this.transactionKey();
    this.setStatus(p, 'WAITING_FOR_DEPOSIT');
  }

  private approve(p: Payment): void {
    p.approvedAt = this.clock.now();
    p.balance = p.amount;
    p.lastTransactionKey = this.transactionKey();
    this.approvedByOrder.set(p.orderId, p.paymentKey);
    if (p.escrowProducts) p.escrow = new SimEscrow(p.escrowProducts, p.approvedAt);
    this.setStatus(p, 'DONE');
  }

  /** 취소 한 건을 새 거래 키로 적는다. 남은 금액과 상태는 부르는 쪽이 바꾼다 */
  private recordCancel(p: Payment, cancelAmount: number, cancelReason: string): void {
    p.lastTransactionKey = this.transactionKey();
    p.cancels.push({ cancelAmount, cancelReason, canceledAt: this.clock.now(), transactionKey: p.lastTransactionKey });
  }

  private setStatus(p: Payment, status: PaymentStatus): void {
    p.status = status;
    this.transactionRows = undefined;
    const at = kstIso(this.clock.now());
    this.events.push({
      paymentKey: p.paymentKey,
      ...(p.txId === undefined ? {} : { txId: p.txId }),
      headers: {
        'tosspayments-webhook-transmission-id': `wh_${randomBytes(12).toString('hex')}`,
        'tosspayments-webhook-transmission-time': at,
        'tosspayments-webhook-transmission-retried-count': '0',
      },
      body: { eventType: 'PAYMENT_STATUS_CHANGED', createdAt: at, data: this.view(p) },
    });
  }

  /** 거래 목록(시각 차례)과 거래 키 → 줄 번호. 측정 규모에서 호출마다 다시 만들지 않게 바뀔 때까지 담아 둔다 */
  private transactionIndex(): { rows: TransactionRow[]; indexOf: Map<string, number> } {
    if (this.transactionRows !== undefined) return this.transactionRows;
    const rows: TransactionRow[] = [];
    for (const p of this.payments.values()) {
      if (p.approvedAt !== undefined) rows.push({ key: `${p.paymentKey}:approve`, p, status: 'DONE', amount: p.amount, atMs: p.approvedAt });
      let balance = p.amount;
      p.cancels.forEach((c) => {
        balance -= c.cancelAmount;
        rows.push({ key: c.transactionKey, p, status: balance === 0 ? 'CANCELED' : 'PARTIAL_CANCELED', amount: c.cancelAmount, atMs: c.canceledAt });
      });
    }
    rows.sort((a, b) => a.atMs - b.atMs || a.p.serial - b.p.serial || (a.status === 'DONE' ? -1 : 1));
    const indexOf = new Map(rows.map((r, i) => [r.key, i]));
    this.transactionRows = { rows, indexOf };
    return this.transactionRows;
  }

  private transactionKey(): string {
    return `txsim_${randomBytes(10).toString('hex')}`;
  }

  /** Payment.card 모양. 토스에는 bin 칸이 없어 포트원 모양 결제에만 싣는다 */
  private cardView(p: Payment): Record<string, unknown> {
    const t = p.testCard;
    const number = t?.number ?? `43301234****${String(p.serial % 1000).padStart(3, '0')}*`;
    const bin = t?.bin === undefined ? number.slice(0, 8) : t.bin;
    return {
      issuerCode: t?.issuerCode === undefined ? '61' : t.issuerCode,
      acquirerCode: '31',
      number,
      cardType: t?.cardType ?? '신용',
      ownerType: '개인',
      approveNo: String(p.serial).padStart(8, '0'),
      amount: p.amount,
      ...(p.txId !== undefined && bin !== null ? { bin } : {}),
    };
  }

  /** 토스페이먼츠 Payment 객체 모양(필요한 칸만). 카드 정보는 합성 값이다 */
  private view(p: Payment): Record<string, unknown> {
    const approved = p.approvedAt !== undefined;
    const method = p.method ?? '카드';
    return {
      mId: 'peaketsim',
      version: '2022-11-16',
      paymentKey: p.paymentKey,
      type: 'NORMAL',
      orderId: p.orderId,
      orderName: p.orderName,
      status: p.status,
      requestedAt: kstIso(p.requestedAt),
      approvedAt: approved ? kstIso(p.approvedAt!) : null,
      totalAmount: p.amount,
      balanceAmount: p.balance,
      currency: 'KRW',
      method,
      card: approved && method === '카드' && p.testCard !== null ? this.cardView(p) : null,
      virtualAccount: p.virtualAccount ? { accountType: '일반', accountNumber: p.virtualAccount.accountNumber, bankCode: p.virtualAccount.bankCode, customerName: '시뮬레이터', dueDate: kstIso(p.virtualAccount.dueAt), expired: false, settlementStatus: 'INCOMPLETED', refundStatus: 'NONE' } : null,
      secret: p.secret ?? null,
      useEscrow: p.escrowProducts !== undefined,
      escrowKey: p.escrow?.id ?? null,
      cancels: p.cancels.length
        ? p.cancels.map((c) => ({ cancelAmount: c.cancelAmount, cancelReason: c.cancelReason, canceledAt: kstIso(c.canceledAt), transactionKey: c.transactionKey, cancelStatus: 'DONE' }))
        : null,
      lastTransactionKey: p.lastTransactionKey ?? null,
      ...(p.onsite === undefined ? {} : { onsite: { lastDeclineCode: p.onsite.lastDeclineCode ?? null, lastDeclinedAt: p.onsite.lastDeclinedAt === undefined ? null : kstIso(p.onsite.lastDeclinedAt) } }),
      ...(p.txId === undefined ? {} : { txId: p.txId }),
      ...(p.channelKey === undefined ? {} : { portoneChannelKey: p.channelKey }),
    };
  }
}
