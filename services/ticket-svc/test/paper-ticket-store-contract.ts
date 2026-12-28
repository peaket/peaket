// 매표소 종이 표의 저장소 계약(ADR-0648, docs/features/box-office.md §7·§9). 시험 파일이 아니다.
// 같은 묶음을 메모리 저장소(paper-tickets.test.ts)와 실제 PostgreSQL 저장소(test-int/paper-ticket.int.test.ts)에 돌린다.
import { randomUUID } from 'node:crypto';
import { fakeClock } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import type { PaperTicketSigner, TicketStore } from '../src/modules/ticket/domain/ports.js';
import { TicketConflictError, TicketIssueBlockedError, type TicketRecord } from '../src/modules/ticket/domain/ticket.js';
import { TicketService } from '../src/modules/ticket/application/ticket-service.js';

export const PAPER_NOW = Date.parse('2026-12-29T08:00:00.000Z');

export interface PaperStoreWorld {
  readonly store: TicketStore;
  readonly signer: PaperTicketSigner;
  /** 그 표에 입장 기록(IN·PASS) 하나를 남긴다 */
  enter(ticket: TicketRecord): Promise<void>;
}

export function paperTicketStoreContract(name: string, world: () => PaperStoreWorld): void {
  describe(`매표소 종이 표 저장소(${name})`, () => {
    function boxOffice() {
      const { store, signer, enter } = world();
      const service = new TicketService({ store, clock: fakeClock({ now: PAPER_NOW }), paperSigner: signer });
      const orderId = randomUUID();
      const eventId = randomUUID();
      const seatIds = [randomUUID(), randomUUID()].sort();
      const issue = (issueGeneration = 1) =>
        service.issue({ orderId, eventId, payerAccountId: '', paper: true, seatIds, seatLabels: ['R구역 1열 1번', 'R구역 1열 2번'], gateZones: ['동문', '동문'], issueGeneration });
      const voidGeneration = (issueGeneration: number, ticketIds?: readonly string[]) => service.voidBeforeEntry({ orderId, eventId, issueGeneration, ...(ticketIds ? { ticketIds } : {}) });
      return { service, store, enter, orderId, eventId, seatIds, issue, voidGeneration };
    }

    test(`BX-T6 ① 같은 판매를 두 번 발권해도 표는 한 번만 나오고, 두 번째 답에도 QR이 있다(${name})`, async () => {
      const { issue, seatIds } = boxOffice();
      const first = await issue();
      const second = await issue();
      expect(first.replayed).toBe(false);
      expect(second.replayed).toBe(true);
      expect(first.tickets.map((t) => t.seatId)).toEqual(seatIds);
      expect(first.tickets.map((t) => ({ paper: t.paper, accountId: t.accountId, payerAccountId: t.payerAccountId, status: t.status }))).toEqual([
        { paper: true, accountId: null, payerAccountId: null, status: 'ISSUED' },
        { paper: true, accountId: null, payerAccountId: null, status: 'ISSUED' },
      ]);
      expect(second.tickets.map((t) => t.ticketId)).toEqual(first.tickets.map((t) => t.ticketId));
      for (const t of [...first.tickets, ...second.tickets]) expect(t.paper && t.paperQr).toMatch(/^[0-9A-Z $%*+\-./:]{170}$/);
    });

    test(`BX-T6 ② 같은 판매·세대에 다른 좌석이면 거절하고, 발권을 막은 판매에는 표가 나오지 않는다(${name})`, async () => {
      const { service, issue, orderId, eventId } = boxOffice();
      await issue();
      await expect(service.issue({ orderId, eventId, payerAccountId: '', paper: true, seatIds: [randomUUID()], issueGeneration: 1 })).rejects.toThrow(TicketConflictError);
      const blocked = boxOffice();
      await blocked.service.blockIssue({ orderId: blocked.orderId });
      await expect(blocked.issue()).rejects.toThrow(TicketIssueBlockedError);
    });

    test(`BX-T6 ③ 종이 표는 계정으로 찾는 목록·조사·후기 자격·회수에 나오지 않는다(${name})`, async () => {
      const { store, issue, eventId } = boxOffice();
      const [ticket] = (await issue()).tickets;
      const account = randomUUID();
      expect(await store.list({ accountId: account, limit: 10 })).toEqual({ tickets: [] });
      expect(await store.listHeld(account, eventId, ['ISSUED', 'ACTIVE'])).toEqual([]);
      expect(await store.listFraudTickets({ eventId, seatKeys: ['R구역1열1번'] })).toEqual([]);
      expect(await store.listReviewEligibility(eventId)).toEqual([]);
      expect(await store.reclaimBasis?.({ ticketId: ticket!.ticketId, nowMs: PAPER_NOW })).toBeUndefined();
      await expect(
        store.reclaimTransfer!({ approvalId: randomUUID(), ticketId: ticket!.ticketId, expectedPayerAccountId: account, expectedHolderAccountId: account, nowMs: PAPER_NOW }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });

    test(`BX-T6 ④ 팬 취소와 부정 예매 취소는 종이 표를 끝내지 못하고, 회차 취소는 끝낸다(${name})`, async () => {
      const { store, issue, orderId, eventId } = boxOffice();
      const ticketId = (await issue()).tickets[0]!.ticketId;
      const account = randomUUID();
      expect(await store.cancel({ orderId, ticketIds: [ticketId], requestedByAccountId: account, cancellationId: randomUUID(), nowMs: PAPER_NOW })).toEqual([{ ticketId, result: 'NOT_PAYER_HOLDER' }]);
      expect(await store.operatorCancel({ approvalId: randomUUID(), fraudCaseId: randomUUID(), eventId, targets: [{ ticketId, expectedHolderAccountId: account }], nowMs: PAPER_NOW })).toEqual([
        { ticketId, result: 'SKIPPED_HOLDER_CHANGED', orderId },
      ]);
      expect(await store.eventCancel({ cancellationRequestId: randomUUID(), eventId, targets: [{ ticketId, cancellationId: randomUUID() }], nowMs: PAPER_NOW })).toEqual([
        { ticketId, result: 'CANCELED', orderId, holderAccountId: null, transferWithdrawn: false },
      ]);
    });

    test(`BX-T8 ① 한 장이라도 입장했으면 무효로 하지 않고 표를 그대로 둔다(${name})`, async () => {
      const { issue, voidGeneration, enter } = boxOffice();
      const { tickets } = await issue();
      await enter(tickets[1]!);
      expect(await voidGeneration(1)).toEqual({ voided: 0, alreadyEntered: 1 });
      // 무효로 할 표를 하나만 골라도 같은 판매에 입장한 표가 있으면 바꾸지 않는다
      expect(await voidGeneration(1, [tickets[0]!.ticketId])).toEqual({ voided: 0, alreadyEntered: 1 });
      expect((await issue()).tickets.map((t) => t.status)).toEqual(['ISSUED', 'ISSUED']);
    });

    test(`BX-T8 ② 입장 전이면 그 세대만 무효로 하고, 다음 세대로 다시 뽑을 수 있다(${name})`, async () => {
      const { issue, voidGeneration } = boxOffice();
      const lost = await issue(1);
      expect(await voidGeneration(1)).toEqual({ voided: 2, alreadyEntered: 0 });
      expect(await voidGeneration(1)).toEqual({ voided: 0, alreadyEntered: 0 });
      const reprinted = await issue(2);
      expect(reprinted.replayed).toBe(false);
      expect(reprinted.tickets.map((t) => t.status)).toEqual(['ISSUED', 'ISSUED']);
      // 옛 표의 QR은 다시 주지 않는다. 끊긴 스캐너는 서명만 보고 통과시킨다
      const old = await issue(1);
      expect(old.tickets.map((t) => t.ticketId)).toEqual(lost.tickets.map((t) => t.ticketId));
      expect(old.tickets.map((t) => ({ status: t.status, hasQr: t.paper === true && t.paperQr !== undefined }))).toEqual([
        { status: 'VOIDED', hasQr: false },
        { status: 'VOIDED', hasQr: false },
      ]);
      // 세대 하나만 본다: 1세대를 다시 무효로 해도 2세대 표는 그대로다
      await voidGeneration(1);
      expect((await issue(2)).tickets.map((t) => t.status)).toEqual(['ISSUED', 'ISSUED']);
    });
  });
}
