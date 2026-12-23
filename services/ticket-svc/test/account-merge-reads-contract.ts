// F-05-11-merge 계정 병합 읽기 포트(AccountMergeReads) 계약. 메모리 짝(test/account-merge-reads.test.ts, T6)과
// 실제 PostgreSQL 어댑터(test-int/account-merge-reads.int.test.ts, T7)에 같은 시험을 돌린다(짝 가짜, peaket-test-antipatterns 원칙 3).
// 계획 docs/review/plans/F-05-11-merge.md §3·§4 AccountMergeReads·§5 T6·T7. 정본: POL-034·identity.md 108행(흡수 계정 티켓은 불변식 위반),
// ADR-0051 결정 10·transfer-refund 153행(입장 시작~마감 동결, 마감은 entry_close.closed_at).
// - 공유 DB에서 다른 시험의 표와 섞이지 않게 계정·회차·티켓 ID는 시험마다 새로 만든다(TA-V09).
// - 50시간 대체값은 포트가 적용하지 않는다(도메인 몫, 계획 M14): 마감 행 없는 60시간 전 시작 회차도 후보다.
// - entryCandidates는 순서를 정하지 않았으므로 (보유자, 회차) 순으로 정렬해 견준다. absorbedTicketIds는 오름차순이 계약이라 그대로 견준다.
import { randomUUID } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import type { AccountMergeReads, MergeEntryCandidate } from '../src/modules/ticket/domain/account-merge.js';
import type { TicketStatus } from '../src/modules/ticket/domain/ticket.js';

export interface SeedTicket {
  readonly ticketId: string;
  readonly accountId: string;
  readonly payerAccountId: string;
  readonly eventId: string;
  readonly status: TicketStatus;
  /** 없으면 event_starts_at이 비어 있는 표 */
  readonly eventStartsAtMs?: number;
  /** 회차의 입장 시작. 없으면 모르는 회차 */
  readonly entryOpensAtMs?: number;
}

export interface AccountMergeReadsHarness {
  readonly reads: AccountMergeReads;
  putTicket(t: SeedTicket): Promise<void>;
  putEntryClose(eventId: string, closedAtMs: number): Promise<void>;
}

const HOUR = 3_600_000;
/** 기준 시각(정본 예와 다른 값) */
const NOW = Date.parse('2026-12-19T21:03:41.517+09:00');
const ALL_STATUSES: readonly TicketStatus[] = ['ISSUED', 'ACTIVE', 'TRANSFER_PENDING', 'CANCEL_REQUESTED', 'REFUNDED', 'FLAGGED', 'VOIDED'];

const byKey = (a: MergeEntryCandidate, b: MergeEntryCandidate): number => `${a.accountId}/${a.eventId}`.localeCompare(`${b.accountId}/${b.eventId}`);
const sorted = (c: readonly MergeEntryCandidate[]): MergeEntryCandidate[] => [...c].sort(byKey);
const cand = (accountId: string, eventId: string, eventStartsAtMs: number, entryClosesAtMs?: number): MergeEntryCandidate =>
  entryClosesAtMs === undefined ? { accountId, eventId, eventStartsAtMs } : { accountId, eventId, eventStartsAtMs, entryClosesAtMs };

/**
 * tag: 메모리는 T6, 실제 PostgreSQL은 T7(시험 이름의 묶음 세부 번호). 같은 원문자는 같은 판정이다.
 */
export function accountMergeReadsContract(name: string, tag: 'T6' | 'T7', make: () => Promise<AccountMergeReadsHarness>): void {
  const id = (n: string) => `F-05-11-merge ${tag}-${n} I-T31`;

  async function seed(h: AccountMergeReadsHarness, t: Partial<SeedTicket> & { accountId: string }): Promise<string> {
    const ticketId = t.ticketId ?? randomUUID();
    await h.putTicket({
      ticketId,
      accountId: t.accountId,
      payerAccountId: t.payerAccountId ?? t.accountId,
      eventId: t.eventId ?? randomUUID(),
      status: t.status ?? 'ACTIVE',
      ...('eventStartsAtMs' in t ? (t.eventStartsAtMs === undefined ? {} : { eventStartsAtMs: t.eventStartsAtMs }) : { eventStartsAtMs: NOW - HOUR }),
      ...(t.entryOpensAtMs === undefined ? {} : { entryOpensAtMs: t.entryOpensAtMs }),
    });
    return ticketId;
  }

  describe(`계정 병합 읽기 포트 계약 — ${name}`, () => {
    test(`${id('①')} absorbedTicketIds는 보유자·결제자·둘 다인 표를 상태와 상관없이 겹침 없이 오름차순으로 준다`, async () => {
      const h = await make();
      const A = randomUUID();
      const X = randomUUID();
      const ids: string[] = [];
      for (const status of ALL_STATUSES) ids.push(await seed(h, { accountId: A, payerAccountId: X, status }));
      ids.push(await seed(h, { accountId: X, payerAccountId: A, status: 'REFUNDED' }));
      ids.push(await seed(h, { accountId: X, payerAccountId: A }));
      ids.push(await seed(h, { accountId: A, payerAccountId: A, status: 'VOIDED' }));
      ids.push(await seed(h, { accountId: A, payerAccountId: A }));
      expect(await h.reads.absorbedTicketIds({ accountId: A, limit: 100 })).toEqual([...ids].sort());
    });

    test(`${id('②')} absorbedTicketIds는 limit개까지만 오름차순 앞에서부터 준다(개수 −1·개수·개수 +1)`, async () => {
      const h = await make();
      const A = randomUUID();
      const ids: string[] = [];
      for (let n = 0; n < 4; n++) ids.push(await seed(h, { accountId: A, payerAccountId: n % 2 === 0 ? A : randomUUID() }));
      const asc = [...ids].sort();
      expect(await h.reads.absorbedTicketIds({ accountId: A, limit: 3 })).toEqual(asc.slice(0, 3));
      expect(await h.reads.absorbedTicketIds({ accountId: A, limit: 4 })).toEqual(asc);
      expect(await h.reads.absorbedTicketIds({ accountId: A, limit: 5 })).toEqual(asc);
    });

    test(`${id('③')} absorbedTicketIds는 다른 계정의 표를 싣지 않고, 표가 없는 계정은 빈 목록이다`, async () => {
      const h = await make();
      const A = randomUUID();
      const B = randomUUID();
      const mine = await seed(h, { accountId: A });
      await seed(h, { accountId: B });
      await seed(h, { accountId: B, payerAccountId: randomUUID() });
      expect(await h.reads.absorbedTicketIds({ accountId: A, limit: 100 })).toEqual([mine]);
      expect(await h.reads.absorbedTicketIds({ accountId: randomUUID(), limit: 100 })).toEqual([]);
    });

    test(`${id('④')} entryCandidates는 소유권 동결이 시작된 회차만 준다(입장 시작 정각·지남·입장 시작 모르면 공연 24시간 전부터·모두 모름 포함, 1ms 전 제외)`, async () => {
      const h = await make();
      const P = randomUUID();
      const DAY = 24 * HOUR;
      const [opensNow, opensSoon, startOnly, startOnlySoon, unknown] = [randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID()];
      await seed(h, { accountId: P, eventId: opensNow, eventStartsAtMs: NOW + HOUR, entryOpensAtMs: NOW });
      await seed(h, { accountId: P, eventId: opensSoon, eventStartsAtMs: NOW + HOUR, entryOpensAtMs: NOW + 1 });
      await seed(h, { accountId: P, eventId: startOnly, eventStartsAtMs: NOW + DAY });
      await seed(h, { accountId: P, eventId: startOnlySoon, eventStartsAtMs: NOW + DAY + 1 });
      await seed(h, { accountId: P, eventId: unknown, eventStartsAtMs: undefined });
      expect(sorted(await h.reads.entryCandidates({ accountIds: [P], nowMs: NOW }))).toEqual(
        sorted([{ ...cand(P, opensNow, NOW + HOUR), entryOpensAtMs: NOW }, cand(P, startOnly, NOW + DAY), { accountId: P, eventId: unknown }]),
      );
    });

    test(`${id('⑤')} entryCandidates는 마감이 now보다 늦거나 마감 행이 없는 회차만 준다(마감 = now 제외, 60시간 전 시작이어도 마감 행 없으면 포함)`, async () => {
      const h = await make();
      const P = randomUUID();
      const [closedNow, closesLater, noClose, longAgo] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
      const started = NOW - 2 * HOUR;
      await seed(h, { accountId: P, eventId: closedNow, eventStartsAtMs: started });
      await h.putEntryClose(closedNow, NOW);
      await seed(h, { accountId: P, eventId: closesLater, eventStartsAtMs: started });
      await h.putEntryClose(closesLater, NOW + 1);
      await seed(h, { accountId: P, eventId: noClose, eventStartsAtMs: started });
      await seed(h, { accountId: P, eventId: longAgo, eventStartsAtMs: NOW - 60 * HOUR });
      // 연기 전 날짜로 끝난 마감은 옮긴 날짜의 입장을 닫지 않는다(ADR-0531)
      const postponed = randomUUID();
      await seed(h, { accountId: P, eventId: postponed, eventStartsAtMs: NOW + HOUR, entryOpensAtMs: NOW });
      await h.putEntryClose(postponed, NOW - 30 * 24 * HOUR);
      expect(sorted(await h.reads.entryCandidates({ accountIds: [P], nowMs: NOW }))).toEqual(
        sorted([{ ...cand(P, postponed, NOW + HOUR, NOW - 30 * 24 * HOUR), entryOpensAtMs: NOW }, cand(P, closesLater, started, NOW + 1), cand(P, noClose, started), cand(P, longAgo, NOW - 60 * HOUR)]),
      );
    });

    test(`${id('⑥')} entryCandidates는 REFUNDED·VOIDED를 빼고 나머지 다섯 상태를 주며, 결제자만인 표는 주지 않는다`, async () => {
      const h = await make();
      const P = randomUUID();
      const expected: MergeEntryCandidate[] = [];
      for (const status of ALL_STATUSES) {
        const eventId = randomUUID();
        await seed(h, { accountId: P, eventId, status });
        if (status !== 'REFUNDED' && status !== 'VOIDED') expected.push(cand(P, eventId, NOW - HOUR));
      }
      await seed(h, { accountId: randomUUID(), payerAccountId: P });
      expect(sorted(await h.reads.entryCandidates({ accountIds: [P], nowMs: NOW }))).toEqual(sorted(expected));
    });

    test(`${id('⑦')} entryCandidates는 같은 (보유자, 회차) 여러 장을 한 줄로, 계정이 다르면 계정마다 한 줄로 주고 마감 시각을 싣는다`, async () => {
      const h = await make();
      const P = randomUUID();
      const A = randomUUID();
      const E = randomUUID();
      const close = NOW + 3 * HOUR + 17 * 60_000;
      for (let n = 0; n < 3; n++) await seed(h, { accountId: P, eventId: E });
      await seed(h, { accountId: A, eventId: E });
      await seed(h, { accountId: A, eventId: E, status: 'REFUNDED' });
      await h.putEntryClose(E, close);
      expect(sorted(await h.reads.entryCandidates({ accountIds: [P, A], nowMs: NOW }))).toEqual(sorted([cand(P, E, NOW - HOUR, close), cand(A, E, NOW - HOUR, close)]));
      // 묻지 않은 계정은 싣지 않는다
      expect(sorted(await h.reads.entryCandidates({ accountIds: [A], nowMs: NOW }))).toEqual([cand(A, E, NOW - HOUR, close)]);
    });
  });
}
