// 매표소 모듈의 포트(ADR-0648). 구현은 adapters에 있다.
import type { SeatRef } from '../../inventory/index.js';
import type { SeatRefunds, WalkupCancelReason, WalkupRefundStatus, WalkupSale, WalkupSaleStatus, WalkupSeat, WindowStatus } from './walkup-sale.js';

/** 회차의 매표소 설정과 상태(walkup_window) */
export interface WalkupWindow {
  readonly eventId: string;
  readonly enabled: boolean;
  readonly status: WindowStatus;
}

/** 감사 기록에 남기는 사람. 실행기가 한 일은 system이다 */
export interface AuditActor {
  readonly accountId?: string;
  readonly deviceId?: string;
}

export interface NewWalkupSale {
  readonly saleId: string;
  readonly eventId: string;
  readonly sellerAccountId: string;
  readonly deviceId: string;
  readonly seats: readonly WalkupSeat[];
  readonly amount: number;
  readonly idempotencyKey: string;
  readonly holdExpiresAtMs: number;
  readonly nowMs: number;
}

export type CreateSaleResult = 'CREATED' | 'HELD_SALE_EXISTS' | 'WINDOW_NOT_OPEN';

export interface WalkupTotals {
  readonly soldCount: number;
  readonly soldAmount: number;
  readonly canceledCount: number;
}

/**
 * 매표소 판매 저장소. 상태를 바꾸는 연산은 지금 상태를 조건으로 건 UPDATE와 감사 기록을 한 트랜잭션에 쓰고, 조건이 맞지 않으면 undefined·false다.
 * 좌석 판매 행(seat_sale)과 좌석 사건도 같은 트랜잭션에 쓴다
 */
export interface WalkupSaleStore {
  window(eventId: string): Promise<WalkupWindow | undefined>;
  /** 켬·끔. 열었거나 닫은 뒤에는 바꾸지 않고 false다 */
  setEnabled(q: { eventId: string; enabled: boolean; actor: AuditActor; nowMs: number }): Promise<boolean>;
  /** READY → OPEN, CLOSED → OPEN(다시 열기). 이미 OPEN이면 true */
  open(q: { eventId: string; actor: AuditActor; nowMs: number }): Promise<boolean>;
  /** OPEN → CLOSED. 끝나지 않은 판매가 있으면 닫지 않고 false. force면 판매가 남아도 닫는다(회차 취소) */
  close(q: { eventId: string; actor: AuditActor; nowMs: number; force?: boolean }): Promise<boolean>;
  unsettledCount(eventId: string): Promise<number>;
  totals(eventId: string): Promise<WalkupTotals>;

  /** 온라인에서 아직 결제가 끝나지 않은 주문 수 */
  onlineOrdersInProgress(eventId: string): Promise<number>;
  /** 회차 취소가 확정됐는가 */
  eventCancelled(eventId: string): Promise<boolean>;
  /** 활성 판매 행이 있거나 입장 시작 뒤 취소돼 팔면 안 되는 좌석 ID */
  blockedSeatIds(q: { eventId: string; entryOpensAtMs: number }): Promise<ReadonlySet<string>>;

  create(sale: NewWalkupSale): Promise<CreateSaleResult>;
  find(saleId: string): Promise<WalkupSale | undefined>;
  findByIdempotencyKey(q: { eventId: string; sellerAccountId: string; idempotencyKey: string }): Promise<WalkupSale | undefined>;
  list(q: { eventId: string; sellerAccountId?: string; status?: WalkupSaleStatus; limit: number }): Promise<WalkupSale[]>;

  /** HELD → COLLECTING과 좌석 판매 행 PENDING. SEAT_TAKEN이면 아무것도 바꾸지 않는다 */
  startCollecting(q: { saleId: string; actor: AuditActor; nowMs: number }): Promise<'STARTED' | 'SEAT_TAKEN' | 'CONFLICT'>;
  requestStop(q: { saleId: string; actor: AuditActor; nowMs: number }): Promise<boolean>;
  /** COLLECTING → SOLD, 좌석 판매 행 SOLD */
  markSold(q: { saleId: string; nowMs: number }): Promise<boolean>;
  /** HELD·COLLECTING → RELEASED, 좌석 판매 행 지움. detail은 감사용 까닭이다 */
  releaseSale(q: { saleId: string; from: 'HELD' | 'COLLECTING'; detail: string; actor: AuditActor; nowMs: number }): Promise<boolean>;
  /** 표 번호를 적는다. 세대가 다르면 적지 않는다 */
  saveTickets(q: { saleId: string; generation: number; tickets: ReadonlyMap<string, string>; nowMs: number }): Promise<boolean>;
  /** 다시 뽑기: 앞 표를 무효로 한 뒤 세대를 올리고 표 번호를 비운다 */
  nextGeneration(q: { saleId: string; from: number; detail: string; actor: AuditActor; nowMs: number }): Promise<boolean>;
  confirmPrint(q: { saleId: string; actor: AuditActor; nowMs: number }): Promise<boolean>;
  /** SOLD → CANCELED, 좌석 판매 행 RETURNED */
  cancel(q: { saleId: string; cancellationId: string; reason: WalkupCancelReason; refunds: SeatRefunds; note?: string; actor: AuditActor; nowMs: number }): Promise<boolean>;
  setRefundStatus(q: { saleId: string; status: Exclude<WalkupRefundStatus, 'PENDING'>; nowMs: number }): Promise<void>;

  /** 살필 때가 된 판매를 잡는다(다음 시각을 미리 밀어 다른 파드가 같은 것을 잡지 않게 한다) */
  claimDue(q: { nowMs: number; holdMs: number; limit: number }): Promise<WalkupSale[]>;
  /** 다음에 볼 시각. undefined면 더 보지 않는다. cardDeclinedAtMs가 있으면 카드가 거절된 시각도 함께 적는다 */
  scheduleCheck(q: { saleId: string; atMs: number | undefined; cardDeclinedAtMs?: number }): Promise<void>;
  /** 회차 취소가 확정됐는데 팔렸거나 끝나지 않은 판매가 남은 것 */
  salesOfCancelledEvents(limit: number): Promise<WalkupSale[]>;
}

export type OnsitePaymentState = 'APPROVED' | 'NOT_CHARGED' | 'WAITING' | 'NONE';

export interface OnsitePaymentReading {
  readonly state: OnsitePaymentState;
  /** 단말기가 마지막으로 카드를 거절한 시각. 거절돼도 state는 WAITING이다 */
  readonly cardDeclinedAtMs?: number;
}

/** payment-svc의 단말기 결제(docs/api/proto/peaket/payment/v1/payment.proto StartOnsitePayment 등) */
export interface OnsitePayments {
  /** 단말기 결제를 쓸 수 있는 환경인가. 모르면 false */
  available(): Promise<boolean>;
  /** @throws OnsitePaymentUnavailable 보냈는지 모르거나 설정이 없음. 같은 판매를 다시 부르면 된다 */
  start(q: { saleId: string; eventId: string; amount: number; orderName: string; terminalId: string }): Promise<void>;
  /** NOT_FOUND: 결제 기록이 없다(보낸 적이 없다). @throws OnsitePaymentUnavailable */
  stop(saleId: string): Promise<'STOPPED' | 'ALREADY_APPROVED' | 'NOT_FOUND'>;
  /** 결제사가 확인한 결과. NOT_CHARGED는 승인이 없음이 확정된 것이다. @throws OnsitePaymentUnavailable */
  read(saleId: string): Promise<OnsitePaymentReading>;
}

export class OnsitePaymentUnavailable extends Error {
  constructor(cause?: unknown) {
    super('단말기 결제 서비스가 답하지 않았다', { cause });
    this.name = 'OnsitePaymentUnavailable';
  }
}

export type PaperRefundOutcome = 'CANCELLED' | 'PENDING' | 'REJECTED' | 'UNKNOWN' | 'REFUND_ACCOUNT_REQUIRED';
export interface WalkupRefunds {
  cancel(q: { orderId: string; cancellationId: string; amount: number; reason: string; deadlineMs: number }): Promise<PaperRefundOutcome>;
}

export interface PaperTicket {
  readonly seatId: string;
  readonly ticketId: string;
  /** QR v2 글자. 저장하거나 로그에 남기지 않는다 */
  readonly qr: string;
}

/** ticket-svc의 종이 표 */
export interface PaperTickets {
  /** 판매·세대로 멱등하다. @throws PaperTicketsUnavailable */
  issue(q: { saleId: string; eventId: string; generation: number; seats: readonly WalkupSeat[]; eventStartsAtMs: number }): Promise<PaperTicket[]>;
  /** 입장 기록이 하나라도 있으면 아무것도 바꾸지 않고 ENTERED다. 다시 불러도 같다. @throws PaperTicketsUnavailable */
  voidUnlessEntered(q: { saleId: string; eventId: string; generation: number }): Promise<'VOIDED' | 'ENTERED'>;
}

export class PaperTicketsUnavailable extends Error {
  constructor(cause?: unknown) {
    super('티켓 서비스가 답하지 않았다', { cause });
    this.name = 'PaperTicketsUnavailable';
  }
}

/** 회차의 판매 설정 가운데 매표소가 쓰는 값 */
export interface BoxOfficeEvent {
  readonly eventId: string;
  readonly title?: string;
  readonly perAccountLimit: number;
  readonly saleEndsAtMs: number;
  readonly entryOpensAtMs: number;
  readonly eventStartsAtMs: number;
}

/** 좌석맵과 회차 설정 */
export interface BoxOfficeCatalog {
  /** 회차가 없거나 좌석맵 판이 없으면 undefined */
  event(eventId: string): Promise<BoxOfficeEvent | undefined>;
  /** 판매 대상이고 비트가 꺼진 좌석. 좌석 저장소를 쓸 수 없으면 undefined */
  freeSeats(eventId: string): Promise<WalkupSeat[] | undefined>;
  /** 팔 수 있는 좌석으로 바꾼다. 하나라도 판매 대상이 아니거나 가격이 없으면 undefined */
  seats(eventId: string, seatIds: readonly string[]): Promise<WalkupSeat[] | undefined>;
}

/** 회차를 올린 파트너(core-svc). 읽지 못하면 던진다 */
export interface EventOwners {
  promoterOf(eventId: string): Promise<string | undefined>;
}

export interface BoxOfficeLogger {
  info(obj: object, msg: string): void;
  warn(obj: object, msg: string): void;
  error(obj: object, msg: string): void;
}

export const toSeatRef = (s: WalkupSeat): SeatRef => ({ seatId: s.seatId, index: s.index, sectionId: s.sectionId, sectionIndex: s.sectionIndex, seatOffset: s.seatOffset, tierId: s.tierId });
