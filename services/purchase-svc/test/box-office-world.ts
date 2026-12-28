// 매표소 시험의 무대: 진짜 쓰임새와 규칙에 메모리 저장소와 이웃 서비스 대역(포트를 구현)을 잇는다. 시각은 손으로 옮긴다.
import { fakeClock } from '@peaket/platform';
import {
  type BoxOfficeCatalog,
  type BoxOfficeEvent,
  createBoxOffice,
  MemoryWalkupSaleStore,
  type OnsitePaymentReading,
  type OnsitePayments,
  type OnsitePaymentState,
  OnsitePaymentUnavailable,
  type PaperTicket,
  type PaperTickets,
  PaperTicketsUnavailable,
  type WalkupActor,
  type WalkupRefunds,
  type WalkupSeat,
} from '../src/modules/box-office/index.js';
import { MemoryWalkupSeats } from '../src/modules/inventory/index.js';
import { WeekendBusinessCalendar } from '../src/modules/refund/index.js';
import { customerRefundOf } from '../src/box-office-wiring.js';

const HOUR = 3_600_000;
export const EVENT = '0194f065-0000-7000-8000-0000000000e1';
export const PROMOTER = '0194f065-0000-7000-8000-0000000000f1';
/** 공연 시작 2026-12-31(목) 19:00 KST, 입장 시작 18:00, 온라인 판매 종료 전날 19:00 */
export const STARTS_AT = Date.parse('2026-12-31T10:00:00.000Z');
export const ENTRY_OPENS_AT = STARTS_AT - HOUR;
export const SALE_ENDS_AT = STARTS_AT - 24 * HOUR;
/** 기본 '지금': 입장 시작 1시간 전(매표소를 열 수 있다) */
export const BEFORE_ENTRY = ENTRY_OPENS_AT - HOUR;

const uuid = (tail: string): string => `0194f065-0000-7000-8000-${tail.padStart(12, '0')}`;
export const seatId = (n: number): string => uuid(String(n));
export const seat = (n: number): WalkupSeat => ({ seatId: seatId(n), index: n, sectionId: 'S1', sectionIndex: 0, seatOffset: n, tierId: 'R', label: `R구역 1열 ${n}번`, tierName: 'R석', gateZone: '서문', price: 50_000 });

const staff = (tail: string, role: WalkupActor['role']): WalkupActor => ({ accountId: uuid(tail), role, eventId: EVENT, deviceId: `device-${tail}` });
export const SELLER = staff('c001', 'box_office');
export const OTHER_SELLER = staff('c002', 'box_office');
export const LEAD = staff('d001', 'gate_lead');

/** payment-svc와 단말기의 대역: 결제사 원장처럼 판매마다 결과 하나를 둔다 */
export class TerminalDouble implements OnsitePayments {
  readonly ledger = new Map<string, OnsitePaymentState>();
  readonly started: { saleId: string; amount: number; terminalId: string }[] = [];
  readonly stopped = new Set<string>();
  /** 판매마다 카드가 마지막으로 거절된 시각 */
  readonly declinedAt = new Map<string, number>();
  usable = true;
  down = false;

  async available(): Promise<boolean> {
    return this.usable;
  }
  async start(q: Parameters<OnsitePayments['start']>[0]): Promise<void> {
    this.#reachable();
    this.started.push({ saleId: q.saleId, amount: q.amount, terminalId: q.terminalId });
    if (!this.ledger.has(q.saleId)) this.ledger.set(q.saleId, 'WAITING');
  }
  async stop(saleId: string): Promise<'STOPPED' | 'ALREADY_APPROVED' | 'NOT_FOUND'> {
    this.#reachable();
    const state = this.ledger.get(saleId);
    if (state === undefined) return 'NOT_FOUND';
    if (state === 'APPROVED') return 'ALREADY_APPROVED';
    this.stopped.add(saleId);
    return 'STOPPED';
  }
  async read(saleId: string): Promise<OnsitePaymentReading> {
    this.#reachable();
    const cardDeclinedAtMs = this.declinedAt.get(saleId);
    return { state: this.ledger.get(saleId) ?? 'NONE', ...(cardDeclinedAtMs !== undefined ? { cardDeclinedAtMs } : {}) };
  }
  #reachable(): void {
    if (this.down) throw new OnsitePaymentUnavailable();
  }
}

/** ticket-svc의 대역: 판매·세대마다 표를 한 번만 만들고, 입장한 표는 무효로 하지 않는다 */
export class TicketDouble implements PaperTickets {
  readonly issued = new Map<string, PaperTicket[]>();
  readonly voided = new Set<string>();
  readonly entered = new Set<string>();
  down = false;

  async issue(q: Parameters<PaperTickets['issue']>[0]): Promise<PaperTicket[]> {
    if (this.down) throw new PaperTicketsUnavailable();
    const key = `${q.saleId}/${q.generation}`;
    const tickets = this.issued.get(key) ?? q.seats.map((s) => ({ seatId: s.seatId, ticketId: `${q.saleId.slice(0, 24)}${String(q.generation * 1000 + s.index).padStart(12, '0')}`, qr: `QR:${key}:${s.index}` }));
    this.issued.set(key, tickets);
    return tickets;
  }
  async voidUnlessEntered(q: { saleId: string; generation: number }): Promise<'VOIDED' | 'ENTERED'> {
    if (this.down) throw new PaperTicketsUnavailable();
    const key = `${q.saleId}/${q.generation}`;
    if (this.entered.has(key)) return 'ENTERED';
    this.voided.add(key);
    return 'VOIDED';
  }
}

export class RefundDouble implements WalkupRefunds {
  readonly calls: { orderId: string; amount: number; cancellationId: string }[] = [];
  answer: Awaited<ReturnType<WalkupRefunds['cancel']>> = 'CANCELLED';
  async cancel(q: Parameters<WalkupRefunds['cancel']>[0]): ReturnType<WalkupRefunds['cancel']> {
    this.calls.push({ orderId: q.orderId, amount: q.amount, cancellationId: q.cancellationId });
    return this.answer;
  }
}

export function boxOfficeWorld() {
  const clock = fakeClock({ now: BEFORE_ENTRY });
  const store = new MemoryWalkupSaleStore();
  const seats = new MemoryWalkupSeats(() => clock.now());
  const payments = new TerminalDouble();
  const tickets = new TicketDouble();
  const refunds = new RefundDouble();
  const all = [1, 2, 3, 4, 5, 6].map(seat);
  const event: BoxOfficeEvent = { eventId: EVENT, title: '겨울 콘서트', perAccountLimit: 6, saleEndsAtMs: SALE_ENDS_AT, entryOpensAtMs: ENTRY_OPENS_AT, eventStartsAtMs: STARTS_AT };
  const catalog: BoxOfficeCatalog = {
    event: async (id) => (id === EVENT ? event : undefined),
    freeSeats: async () => all.filter((s) => !seats.taken.has(`${EVENT}/${s.index}`)),
    seats: async (_id, ids) => {
      const found = all.filter((s) => ids.includes(s.seatId));
      return found.length === ids.length ? found : undefined;
    },
  };
  let stopped = false;
  const logs: { level: string; kind: unknown }[] = [];
  const logger = (level: string) => (obj: object) => void logs.push({ level, kind: (obj as { kind?: unknown }).kind });
  const parts = createBoxOffice({
    store,
    catalog,
    seats,
    payments,
    tickets,
    refunds,
    owners: { promoterOf: async (id) => (id === EVENT ? PROMOTER : undefined) },
    customerRefund: customerRefundOf(new WeekendBusinessCalendar()),
    saleStopped: () => stopped,
    clock,
    logger: { info: logger('info'), warn: logger('warn'), error: logger('error') },
  });
  let keys = 0;
  const world = {
    ...parts,
    clock,
    store,
    seats,
    payments,
    tickets,
    refunds,
    logs,
    stopSale: () => {
      stopped = true;
    },
    /** 시각을 옮기고 실행기를 한 번 돌린다 */
    async advance(ms: number): Promise<void> {
      clock.advance(ms);
      await parts.runner.tick();
    },
    async openOffice(): Promise<void> {
      await parts.office.setEnabled({ eventId: EVENT, tenantId: PROMOTER, enabled: true, accountId: LEAD.accountId });
      await parts.office.open(LEAD);
    },
    hold: (numbers: readonly number[], actor: WalkupActor = SELLER) => parts.sales.hold({ actor, seatIds: numbers.map(seatId), idempotencyKey: `key-${++keys}` }),
    /** 잡기부터 결제 확인·발권까지 */
    async sell(numbers: readonly number[], actor: WalkupActor = SELLER) {
      const held = await world.hold(numbers, actor);
      await parts.sales.startPayment(held.saleId, actor);
      payments.ledger.set(held.saleId, 'APPROVED');
      await world.advance(1_000);
      return parts.sales.get(held.saleId, actor);
    },
    freeNumbers: async (): Promise<number[]> => (await parts.office.freeSeats(EVENT)).map((s) => s.index),
  };
  return world;
}
