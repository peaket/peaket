// F-05-11-merge-purchase 계정 병합 읽기 포트(AccountMergeReads) 계약. 메모리 짝(test/account-merge-reads.test.ts, T8)과
// 실제 PostgreSQL 어댑터(test-int/account-merge-reads.int.test.ts, T9)에 같은 시험을 돌린다(짝 가짜, peaket-test-antipatterns 원칙 3).
// 계획 docs/review/plans/F-05-11-merge-purchase.md §3·§4 AccountMergeReads·§5 T8·T9. 정본: POL-034·identity.md 108행(막는 사유),
// docs/data.md §2 seat_hold(status HELD·RELEASED·EXPIRED, kind FAN·PRIORITY)·purchase_order(status 열셋), 감독 결정 D-1·D-3·D-4.
// - 공유 DB에서 다른 시험의 행과 섞이지 않게 계정·회차·주문 ID는 시험마다 새로 만든다(TA-V09). 회차 ID는 실제 표의 월 파티션 범위에 드는 UUIDv7이다.
// - 만료·연장 여유는 포트가 판정하지 않는다(도메인 몫, 계획 §3 2·M2): 원장 만료가 이미 지난 HELD 행도 낸다(⑧).
// - 창 경계는 held_at > sinceMs다(= since 제외, since + 1ms 포함). held_at이 빈 옛 행은 내지 않는다.
// - heldHolds는 계정·회차 오름차순이 계약이라 그대로 견준다. sessionCandidates는 순서를 정하지 않았으므로 (계정, 회차, 세션) 순으로 정렬해 견준다.
//   pendingOrders는 주문 ID 오름차순이 계약이라 그대로 견준다.
import { randomUUID } from 'node:crypto';
import { systemClock, uuidv7 } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import type { AccountMergeReads, MergeHeldHold, MergePendingOrder, MergeSessionCandidate } from '../src/modules/booking/domain/account-merge.js';
import type { OrderStatus } from '../src/modules/booking/domain/order.js';

export interface SeedHold {
  readonly accountId: string;
  readonly eventId: string;
  readonly status: 'HELD' | 'RELEASED' | 'EXPIRED';
  readonly kind: 'FAN' | 'PRIORITY';
  /** null이면 held_at이 빈 옛 행 */
  readonly heldAtMs: number | null;
  readonly expiresAtMs: number;
  /** 없으면 purchase_session_id가 빈 행 */
  readonly sessionId?: string;
  /** 주문이 가리키는 홀드. 없으면 아무 주문과도 이어지지 않는다 */
  readonly holdId?: string;
}

export interface SeedOrder {
  readonly orderId: string;
  readonly accountId: string;
  readonly status: OrderStatus;
  readonly holdId?: string;
}

export interface AccountMergeReadsHarness {
  readonly reads: AccountMergeReads;
  putHold(h: SeedHold): Promise<void>;
  putOrder(o: SeedOrder): Promise<void>;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** 기준 시각(정본 예와 다른 값). 창의 시작 since = 지금 − 2시간 [가정](계획 §3 1) */
const NOW = Date.parse('2026-12-19T19:43:00.517+09:00');
const SINCE = NOW - 2 * HOUR;
/** 결제 대기 여섯(감독 결정 D-3 (가))과 나머지 일곱(docs/data.md purchase_order.status 열셋) */
const PENDING: readonly OrderStatus[] = ['CREATED', 'AUTHENTICATED', 'ACCEPTED', 'RESERVED', 'UNKNOWN', 'AWAITING_DEPOSIT'];
const NOT_PENDING: readonly OrderStatus[] = ['APPROVED', 'CONFIRMED', 'FAILED', 'EXPIRED', 'COMPENSATED', 'PARTIALLY_REFUNDED', 'REFUNDED'];

const held = (accountId: string, eventId: string, latestExpiresAtMs: number): MergeHeldHold => ({ accountId, eventId, latestExpiresAtMs });
const cand = (accountId: string, eventId: string, sessionId: string): MergeSessionCandidate => ({ accountId, eventId, sessionId });
const byCandidate = (a: MergeSessionCandidate, b: MergeSessionCandidate): number => `${a.accountId}/${a.eventId}/${a.sessionId}`.localeCompare(`${b.accountId}/${b.eventId}/${b.sessionId}`);
const sortedCandidates = (c: readonly MergeSessionCandidate[]): MergeSessionCandidate[] => [...c].sort(byCandidate);
/** 실제 표의 이번 달 파티션에 드는 회차 ID(UUIDv7) */
const newEvent = (): string => uuidv7(systemClock);
/** 구매 세션 ID(입장 토큰 jti 모양) */
const newSession = (): string => `ps-${randomUUID()}`;

/**
 * tag: 메모리는 T8, 실제 PostgreSQL은 T9(시험 이름의 묶음 세부 번호). 같은 원문자는 같은 판정이다.
 */
export function accountMergeReadsContract(name: string, tag: 'T8' | 'T9', make: () => Promise<AccountMergeReadsHarness>): void {
  const id = (n: string) => `F-05-11-merge-purchase ${tag}-${n} I-T31`;

  async function hold(h: AccountMergeReadsHarness, s: Partial<SeedHold> & { accountId: string; eventId: string }): Promise<void> {
    await h.putHold({
      accountId: s.accountId,
      eventId: s.eventId,
      status: s.status ?? 'HELD',
      kind: s.kind ?? 'FAN',
      heldAtMs: s.heldAtMs === undefined ? NOW - 5 * MINUTE : s.heldAtMs,
      expiresAtMs: s.expiresAtMs ?? NOW + 4 * MINUTE,
      ...(s.sessionId !== undefined ? { sessionId: s.sessionId } : {}),
      ...(s.holdId !== undefined ? { holdId: s.holdId } : {}),
    });
  }
  async function order(h: AccountMergeReadsHarness, accountId: string, status: OrderStatus): Promise<string> {
    const orderId = randomUUID();
    await h.putOrder({ orderId, accountId, status });
    return orderId;
  }

  describe(`계정 병합 읽기 포트 계약 — ${name}`, () => {
    test(`${id('①')} heldHolds는 HELD·FAN 행만 (계정, 회차)마다 한 줄로, 가장 늦은 원장 만료와 함께 계정·회차 오름차순으로 준다`, async () => {
      const h = await make();
      const [a, b] = [randomUUID(), randomUUID()].sort() as [string, string];
      const [e1, e2] = [newEvent(), newEvent()].sort() as [string, string];
      // 심는 차례를 답의 차례와 다르게 둔다
      await hold(h, { accountId: b, eventId: e1, expiresAtMs: NOW + 7 * MINUTE });
      await hold(h, { accountId: a, eventId: e2, expiresAtMs: NOW + 2 * MINUTE });
      await hold(h, { accountId: a, eventId: e1, expiresAtMs: NOW + 1 * MINUTE });
      await hold(h, { accountId: a, eventId: e1, expiresAtMs: NOW + 3 * MINUTE });
      await hold(h, { accountId: a, eventId: e1, expiresAtMs: NOW + 2 * MINUTE });
      // 더 늦은 만료여도 HELD·FAN이 아니면 묶음의 만료에 들지 않는다
      await hold(h, { accountId: a, eventId: e1, status: 'RELEASED', expiresAtMs: NOW + 50 * MINUTE });
      await hold(h, { accountId: a, eventId: e1, status: 'EXPIRED', expiresAtMs: NOW + 51 * MINUTE });
      await hold(h, { accountId: a, eventId: e1, kind: 'PRIORITY', expiresAtMs: NOW + 52 * MINUTE });
      // HELD·FAN이 하나도 없는 (계정, 회차)는 줄이 없다
      const e3 = newEvent();
      await hold(h, { accountId: a, eventId: e3, status: 'RELEASED' });
      await hold(h, { accountId: a, eventId: e3, status: 'EXPIRED' });
      await hold(h, { accountId: b, eventId: e3, kind: 'PRIORITY' });
      expect(await h.reads.heldHolds({ accountIds: [b, a], sinceMs: SINCE })).toEqual([held(a, e1, NOW + 3 * MINUTE), held(a, e2, NOW + 2 * MINUTE), held(b, e1, NOW + 7 * MINUTE)]);
    });

    test(`${id('①-2')} heldHolds는 결제가 끝난 주문의 홀드를 내지 않고, 결제 전이거나 실패한 주문의 홀드는 낸다`, async () => {
      const h = await make();
      const accountId = randomUUID();
      const blocked: string[] = [];
      for (const status of [...PENDING, ...NOT_PENDING]) {
        const [eventId, holdId] = [newEvent(), randomUUID()];
        await hold(h, { accountId, eventId, holdId });
        await h.putOrder({ orderId: randomUUID(), accountId, status, holdId });
        if (!['APPROVED', 'CONFIRMED', 'PARTIALLY_REFUNDED', 'REFUNDED'].includes(status)) blocked.push(eventId);
      }
      expect((await h.reads.heldHolds({ accountIds: [accountId], sinceMs: SINCE })).map((x) => x.eventId)).toEqual(blocked.sort());
    });

    test(`${id('②')} heldHolds는 held_at > since인 행만 본다(= since 제외, since + 1ms 포함, held_at 빈 행 제외)`, async () => {
      const h = await make();
      const a = randomUUID();
      const [atSince, justAfter, unknown] = [newEvent(), newEvent(), newEvent()];
      await hold(h, { accountId: a, eventId: atSince, heldAtMs: SINCE });
      await hold(h, { accountId: a, eventId: justAfter, heldAtMs: SINCE + 1 });
      await hold(h, { accountId: a, eventId: unknown, heldAtMs: null });
      expect(await h.reads.heldHolds({ accountIds: [a], sinceMs: SINCE })).toEqual([held(a, justAfter, NOW + 4 * MINUTE)]);
    });

    test(`${id('③')} heldHolds·sessionCandidates는 묻지 않은 계정의 행을 싣지 않고, 행이 없는 계정은 빈 목록이다`, async () => {
      const h = await make();
      const [a, other] = [randomUUID(), randomUUID()];
      const e = newEvent();
      const s = newSession();
      await hold(h, { accountId: a, eventId: e, sessionId: s });
      await hold(h, { accountId: other, eventId: e, sessionId: newSession() });
      expect(await h.reads.heldHolds({ accountIds: [a], sinceMs: SINCE })).toEqual([held(a, e, NOW + 4 * MINUTE)]);
      expect(await h.reads.sessionCandidates({ accountIds: [a], sinceMs: SINCE })).toEqual([cand(a, e, s)]);
      const nobody = randomUUID();
      expect(await h.reads.heldHolds({ accountIds: [nobody], sinceMs: SINCE })).toEqual([]);
      expect(await h.reads.sessionCandidates({ accountIds: [nobody], sinceMs: SINCE })).toEqual([]);
    });

    test(`${id('④')} sessionCandidates는 상태와 상관없이 FAN 행의 (계정, 회차, 세션)을 겹침 없이 주고, 세션 ID 없는 행·PRIORITY·창 밖은 뺀다`, async () => {
      const h = await make();
      const [a, b] = [randomUUID(), randomUUID()];
      const [e1, e2] = [newEvent(), newEvent()];
      const [s1, s2, s3, sPriority, sOld, sEdge] = [newSession(), newSession(), newSession(), newSession(), newSession(), newSession()];
      // 같은 (계정, 회차, 세션) 셋(HELD·RELEASED·EXPIRED) → 한 줄
      await hold(h, { accountId: a, eventId: e1, status: 'HELD', sessionId: s1 });
      await hold(h, { accountId: a, eventId: e1, status: 'RELEASED', sessionId: s1, expiresAtMs: NOW - HOUR });
      await hold(h, { accountId: a, eventId: e1, status: 'EXPIRED', sessionId: s1, expiresAtMs: NOW - HOUR });
      // 같은 회차 다른 세션 → 따로 한 줄
      await hold(h, { accountId: a, eventId: e1, status: 'RELEASED', sessionId: s2 });
      // 다른 계정·다른 회차
      await hold(h, { accountId: b, eventId: e2, status: 'EXPIRED', sessionId: s3 });
      // 빼는 것: 세션 ID 없음, PRIORITY, held_at = since, held_at 없음
      await hold(h, { accountId: a, eventId: e2, status: 'RELEASED' });
      await hold(h, { accountId: a, eventId: e2, kind: 'PRIORITY', sessionId: sPriority });
      await hold(h, { accountId: b, eventId: e1, status: 'RELEASED', heldAtMs: SINCE, sessionId: sOld });
      await hold(h, { accountId: b, eventId: e1, status: 'RELEASED', heldAtMs: null, sessionId: sOld });
      // since + 1ms는 든다
      await hold(h, { accountId: b, eventId: e1, status: 'RELEASED', heldAtMs: SINCE + 1, sessionId: sEdge });
      expect(sortedCandidates(await h.reads.sessionCandidates({ accountIds: [a, b], sinceMs: SINCE }))).toEqual(
        sortedCandidates([cand(a, e1, s1), cand(a, e1, s2), cand(b, e2, s3), cand(b, e1, sEdge)]),
      );
    });

    test(`${id('⑤')} pendingOrders는 결제 대기 여섯만 주문 ID 오름차순으로 주고 나머지 일곱은 뺀다`, async () => {
      const h = await make();
      const a = randomUUID();
      const ids: string[] = [];
      for (const status of PENDING) ids.push(await order(h, a, status));
      for (const status of NOT_PENDING) await order(h, a, status);
      const expected: MergePendingOrder[] = [...ids].sort().map((orderId) => ({ accountId: a, orderId }));
      expect(await h.reads.pendingOrders({ accountId: a, limit: 100 })).toEqual(expected);
    });

    test(`${id('⑤')} pendingOrders는 limit개까지만 오름차순 앞에서부터 준다(개수 −1·개수·개수 +1)`, async () => {
      const h = await make();
      const a = randomUUID();
      const ids: string[] = [];
      for (const status of ['CREATED', 'AWAITING_DEPOSIT', 'UNKNOWN', 'ACCEPTED'] as const) ids.push(await order(h, a, status));
      const asc = [...ids].sort().map((orderId) => ({ accountId: a, orderId }));
      expect(await h.reads.pendingOrders({ accountId: a, limit: 3 })).toEqual(asc.slice(0, 3));
      expect(await h.reads.pendingOrders({ accountId: a, limit: 4 })).toEqual(asc);
      expect(await h.reads.pendingOrders({ accountId: a, limit: 5 })).toEqual(asc);
    });

    test(`${id('⑥')} pendingOrders는 다른 계정의 주문을 싣지 않고, 주문이 없는 계정은 빈 목록이다`, async () => {
      const h = await make();
      const [a, other] = [randomUUID(), randomUUID()];
      const mine = await order(h, a, 'RESERVED');
      await order(h, other, 'CREATED');
      await order(h, other, 'AWAITING_DEPOSIT');
      expect(await h.reads.pendingOrders({ accountId: a, limit: 100 })).toEqual([{ accountId: a, orderId: mine }]);
      expect(await h.reads.pendingOrders({ accountId: randomUUID(), limit: 100 })).toEqual([]);
    });

    test(`${id('⑦')} visibleOrderCount는 EXPIRED만 빼고 여러 계정의 주문을 합해 세며, 없으면 0이다`, async () => {
      const h = await make();
      const [a, b, other] = [randomUUID(), randomUUID(), randomUUID()];
      for (const status of [...PENDING, ...NOT_PENDING]) await order(h, a, status);
      await order(h, a, 'EXPIRED');
      await order(h, b, 'CONFIRMED');
      await order(h, b, 'EXPIRED');
      await order(h, other, 'CONFIRMED');
      // a: 열셋 가운데 EXPIRED 빼고 열둘, b: 하나
      expect(await h.reads.visibleOrderCount({ accountIds: [a] })).toBe(12);
      expect(await h.reads.visibleOrderCount({ accountIds: [a, b] })).toBe(13);
      expect(await h.reads.visibleOrderCount({ accountIds: [randomUUID()] })).toBe(0);
    });

    test(`${id('⑧')} heldHolds는 만료를 판정하지 않는다: 원장 만료가 하루 전인 HELD·FAN 행도 그 만료와 함께 낸다(연장 여유는 도메인 몫)`, async () => {
      const h = await make();
      const a = randomUUID();
      const [e1, e2] = [newEvent(), newEvent()].sort() as [string, string];
      await hold(h, { accountId: a, eventId: e1, expiresAtMs: NOW - 24 * HOUR });
      await hold(h, { accountId: a, eventId: e2, expiresAtMs: NOW - 3 * MINUTE });
      expect(await h.reads.heldHolds({ accountIds: [a], sinceMs: SINCE })).toEqual([held(a, e1, NOW - 24 * HOUR), held(a, e2, NOW - 3 * MINUTE)]);
    });
  });
}
