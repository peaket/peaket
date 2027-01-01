// 온라인 표를 종이로 바꾸는 저장소 계약(ADR-0708, docs/features/box-office.md §7.4). 시험 파일이 아니다.
// 같은 묶음을 메모리(paper-exchange.test.ts)와 실제 PostgreSQL(test-int/paper-exchange.int.test.ts)에 돌린다.
import { randomUUID } from 'node:crypto';
import { type FakeClock, fakeClock } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import { PaperExchange } from '../src/modules/ticket/application/paper-exchange.js';
import { TicketService } from '../src/modules/ticket/application/ticket-service.js';
import type { PaperExchangeStore } from '../src/modules/ticket/domain/paper-exchange.js';
import type { PaperTicketSigner, TicketStore } from '../src/modules/ticket/domain/ports.js';
import { TicketInputError, type TicketRecord } from '../src/modules/ticket/domain/ticket.js';

export const EXCHANGE_NOW = Date.parse('2026-12-31T08:00:00.500Z');
export const STAFF = { staffAccountId: '0194f065-0000-7000-8000-00000000c001', deviceId: '0194f065-0000-7000-8000-00000000d001' };

export interface PaperExchangeWorld {
  readonly tickets: TicketStore;
  readonly store: PaperExchangeStore;
  readonly signer: PaperTicketSigner;
  /** 그 표의 정상 입장 기록을 남긴다 */
  enter(ticket: TicketRecord): Promise<void>;
  /** 보유자를 바꾼다(수락된 양도) */
  handOver(ticket: TicketRecord, toAccountId: string): Promise<void>;
  /** 양도 요청을 보낸 상태로 만든다 */
  offerTransfer(ticket: TicketRecord): Promise<void>;
  /** 그 주문에 '종이로 바꿈'으로 낸 표 사건 */
  announced(orderId: string): Promise<readonly { readonly ticketId: string; readonly accountId: string; readonly occurredAtMs: number }[]>;
}

/** QR에 실린 발권 시각(초). 휴대폰 QR과 달리 종이를 뽑은 때다 */
export function issuedAtSecOf(paperQr: string): number {
  const alphabet = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:';
  const bytes: number[] = [];
  for (let i = 0; i < paperQr.length; i += 3) {
    const digits = [...paperQr.slice(i, i + 3)].map((c) => alphabet.indexOf(c));
    const n = digits.reduce((sum, d, k) => sum + d * 45 ** k, 0);
    bytes.push(...(digits.length === 3 ? [Math.floor(n / 256), n % 256] : [n]));
  }
  return Buffer.from(bytes).readUInt32BE(45);
}

export function paperExchangeStoreContract(name: string, world: () => PaperExchangeWorld): void {
  describe(`온라인 표를 종이로 바꾸는 저장소(${name})`, () => {
    async function booking(seats = 2) {
      const w = world();
      const clock: FakeClock = fakeClock({ now: EXCHANGE_NOW });
      const service = new TicketService({ store: w.tickets, clock });
      const [orderId, eventId, buyer] = [randomUUID(), randomUUID(), randomUUID()];
      const order = { orderId, eventId, payerAccountId: buyer, seatIds: Array.from({ length: seats }, () => randomUUID()), seatLabels: Array.from({ length: seats }, (_, i) => `R구역 1열 ${i + 1}번`), gateZones: Array.from({ length: seats }, () => '동문'), eventStartsAtMs: EXCHANGE_NOW + 3 * 86_400_000 };
      const issued = (await service.issue({ ...order, issueGeneration: 0 })).tickets;
      const byLabel = [...issued].sort((a, b) => a.seatLabel!.localeCompare(b.seatLabel!));
      const paper = new PaperExchange({ store: w.store, signer: w.signer, clock });
      const states = async () => (await paper.list({ orderId, eventId })).map((t) => t.state);
      const exchange = (tickets: readonly TicketRecord[], reissueReason = '') => paper.exchange({ orderId, eventId, ticketIds: tickets.map((t) => t.ticketId), actor: STAFF, reissueReason });
      const confirm = (tickets: readonly TicketRecord[]) => paper.confirmPrint({ eventId, ticketIds: tickets.map((t) => t.ticketId), actor: STAFF });
      return { ...w, clock, service, order, orderId, eventId, buyer, tickets: byLabel, paper, states, exchange, confirm };
    }

    test(`BX-T25 ① 고른 표만 종이로 바꾸고, 표의 주인·주문·상태는 그대로다. QR에는 바꾼 시각이 실린다(${name})`, async () => {
      const b = await booking();
      const [first, second] = b.tickets;
      const { tickets, blocked } = await b.exchange([first!]);
      expect(blocked).toEqual([]);
      expect(tickets.map((t) => [t.ticketId, t.seatLabel, t.gateZone])).toEqual([[first!.ticketId, 'R구역 1열 1번', '동문']]);
      expect(issuedAtSecOf(tickets[0]!.paperQr)).toBe(Math.floor(EXCHANGE_NOW / 1_000));
      expect(await b.states()).toEqual(['PRINTING', 'READY']);
      const replay = await b.service.issue({ ...b.order, issueGeneration: 0 });
      expect(replay.tickets.map((t) => [t.accountId, t.status])).toEqual([[b.buyer, 'ISSUED'], [b.buyer, 'ISSUED']]);
      expect(second!.ticketId).not.toBe(first!.ticketId);
    });

    test(`BX-T25 ② 답을 잃고 다시 보내도 같은 종이를 주고, 인쇄를 확인한 뒤에는 까닭 없이 다시 뽑지 못한다(${name})`, async () => {
      const b = await booking(1);
      const first = await b.exchange(b.tickets);
      b.clock.advance(30_000);
      const again = await b.exchange(b.tickets);
      expect(issuedAtSecOf(again.tickets[0]!.paperQr)).toBe(issuedAtSecOf(first.tickets[0]!.paperQr));
      expect(await b.confirm(b.tickets)).toBe(1);
      expect(await b.confirm(b.tickets)).toBe(0);
      expect(await b.states()).toEqual(['ON_PAPER']);
      const refused = await b.exchange(b.tickets);
      expect([refused.tickets, refused.blocked.map((t) => t.state)]).toEqual([[], ['ON_PAPER']]);
    });

    test(`BX-T25 ③ 다시 뽑은 종이는 같은 초에 뽑아도 앞 종이보다 뒤의 발권 시각을 갖는다(${name})`, async () => {
      const b = await booking(1);
      const old = issuedAtSecOf((await b.exchange(b.tickets)).tickets[0]!.paperQr);
      await b.confirm(b.tickets);
      const next = issuedAtSecOf((await b.exchange(b.tickets, 'LOST')).tickets[0]!.paperQr);
      expect(next).toBe(old + 1);
      expect(await b.states()).toEqual(['PRINTING']);
      // 휴대폰 표를 '다시 뽑기'로 바꾸지 못한다
      const other = await booking(1);
      expect((await other.exchange(other.tickets, 'LOST')).blocked.map((t) => t.state)).toEqual(['READY']);
    });

    test(`BX-T25 ④ 입장한 표, 양도 중인 표, 넘긴 표, 취소한 표가 하나라도 있으면 아무것도 바꾸지 않는다(${name})`, async () => {
      const b = await booking(5);
      const [entered, offered, handed, canceled, free] = b.tickets;
      await b.enter(entered!);
      await b.offerTransfer(offered!);
      await b.handOver(handed!, randomUUID());
      await b.service.cancel({ orderId: b.orderId, ticketIds: [canceled!.ticketId], requestedByAccountId: b.buyer, cancellationId: randomUUID(), nowMs: EXCHANGE_NOW });
      expect(await b.states()).toEqual(['ENTERED', 'TRANSFER_PENDING', 'TRANSFERRED', 'ENDED', 'READY']);
      for (const t of [entered, offered, handed, canceled]) {
        const { tickets, blocked } = await b.exchange([free!, t!]);
        expect(tickets).toEqual([]);
        expect(blocked.map((x) => x.ticketId)).toEqual([t!.ticketId]);
      }
      expect((await b.states()).at(-1)).toBe('READY');
    });

    test(`BX-T25 ⑤ 종이로 들어간 표는 다시 뽑지 못한다(${name})`, async () => {
      const b = await booking(1);
      await b.exchange(b.tickets);
      await b.confirm(b.tickets);
      await b.enter(b.tickets[0]!);
      expect((await b.exchange(b.tickets, 'DAMAGED')).blocked.map((t) => t.state)).toEqual(['ENTERED']);
    });

    test(`BX-T25 ⑥ 다른 주문이나 다른 회차의 표를 섞으면 거절하고, 다른 회차로 물으면 빈 목록이다(${name})`, async () => {
      const [b, other] = [await booking(1), await booking(1)];
      await expect(b.exchange([...b.tickets, ...other.tickets])).rejects.toThrow(TicketInputError);
      expect(await b.states()).toEqual(['READY']);
      expect(await b.paper.list({ orderId: b.orderId, eventId: other.eventId })).toEqual([]);
      expect(await b.paper.confirmPrint({ eventId: other.eventId, ticketIds: [b.tickets[0]!.ticketId], actor: STAFF })).toBe(0);
    });

    test(`BX-T25 ⑦ 종이로 바꾼 표도 온라인 표처럼 취소하고, 회차 취소로도 끝난다(${name})`, async () => {
      const b = await booking(2);
      const [mine, eventWide] = b.tickets;
      await b.exchange(b.tickets);
      const canceled = await b.service.cancel({ orderId: b.orderId, ticketIds: [mine!.ticketId], requestedByAccountId: b.buyer, cancellationId: randomUUID(), nowMs: EXCHANGE_NOW });
      expect(canceled.map((c) => c.result)).toEqual(['REFUND_NOW']);
      const ended = await b.service.eventCancel({ cancellationRequestId: randomUUID(), eventId: b.eventId, targets: [{ ticketId: eventWide!.ticketId, cancellationId: randomUUID() }], nowMs: EXCHANGE_NOW });
      expect(ended.map((c) => c.result)).toEqual(['CANCELED']);
      expect(await b.states()).toEqual(['ENDED', 'ENDED']);
    });

    test(`BX-T29 ① 처음 바꾼 표마다 사건 하나를 예매자 계정으로 낸다. 한 번에 바꾼 표는 시각이 같다(${name})`, async () => {
      const b = await booking(3);
      const [first, second, third] = b.tickets;
      await b.exchange([first!, second!]);
      b.clock.advance(60_000);
      await b.exchange([third!]);
      const events = (await b.announced(b.orderId)).map((e) => `${e.ticketId} ${e.accountId} ${e.occurredAtMs}`);
      expect(events.sort()).toEqual([`${first!.ticketId} ${b.buyer} ${EXCHANGE_NOW}`, `${second!.ticketId} ${b.buyer} ${EXCHANGE_NOW}`, `${third!.ticketId} ${b.buyer} ${EXCHANGE_NOW + 60_000}`].sort());
    });

    test(`BX-T29 ② 되풀이한 요청, 인쇄 확인, 다시 뽑기, 바꾸지 못한 요청은 사건을 내지 않는다(${name})`, async () => {
      const b = await booking(2);
      const [mine, free] = b.tickets;
      await b.exchange([mine!]);
      await b.exchange([mine!]);
      await b.confirm([mine!]);
      await b.exchange([mine!], 'LOST');
      await b.enter(free!);
      await b.exchange([free!]);
      expect((await b.announced(b.orderId)).map((e) => e.ticketId)).toEqual([mine!.ticketId]);
    });

    test(`BX-T25 ⑧ 다시 발권한 주문은 좌석마다 마지막 표만 보인다(${name})`, async () => {
      const b = await booking(1);
      await b.service.voidBeforeEntry({ orderId: b.orderId, eventId: b.eventId, issueGeneration: 0 });
      const [again] = (await b.service.issue({ ...b.order, issueGeneration: 1 })).tickets;
      expect((await b.paper.list({ orderId: b.orderId, eventId: b.eventId })).map((t) => [t.ticketId, t.state])).toEqual([[again!.ticketId, 'READY']]);
    });
  });
}
