// 지급 만료 시도 원장(PayoutApprovalStore.expiry)의 공용 계약 사례(F-06-3 IR-02, 계획 §2.3·§4.2 U-19).
// 메모리 원장(payout-expiry-ledger.test.ts)과 실제 PostgreSQL 원장(test-int/payout-expiry-unknown.int.test.ts I-02)이 같은 사례를 돈다(mock-policy '행동 짝').
// 정본: docs/data.md payout_expiry_attempt·'지급 만료 시도 원장'·§5(잡은 시간 2분, 조건부 갱신)·§5.1(열린 시도 읽기).
import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import type { PayoutApprovalRecord, PayoutApprovalStore } from '../src/modules/payouts/index.js';
import { approvalRow, ledgerOf, PAYOUT_DATE, type PlannedAttempt, type PlannedLedger, plannedStore, POSTPONED } from './payout-expiry-unknown-support.js';

const T = Date.parse('2026-11-30T15:00:00+09:00');
const MIN = 60_000;
/** 잡은 시간 2분 [가정](docs/data.md §5). 코드 상수를 가져오지 않는다 */
const CLAIM_MS = 120_000;

const target = (over: Partial<{ batchId: string; approvalId: string | null; pg: 'TOSS' | 'PORTONE'; payoutDate: string }> = {}) => ({
  batchId: randomUUID(),
  approvalId: null,
  pg: 'TOSS' as const,
  payoutDate: PAYOUT_DATE,
  ...over,
});
const answer = (over: Partial<{ postponedPayoutDate: string; promoterIds: readonly string[]; notifyRequired: boolean }> = {}) => ({
  postponedPayoutDate: POSTPONED,
  promoterIds: ['promoter-a', 'promoter-b'],
  notifyRequired: true,
  ...over,
});
/** 열린 행 하나(없으면 undefined). 열린 행만 보이므로 REFUSED·끝난 행은 undefined다 */
const openRow = async (l: PlannedLedger, batchId: string): Promise<PlannedAttempt | undefined> => (await l.listOpen(1_000)).find((r) => r.batchId === batchId);
const confirmed = async (l: PlannedLedger, over: Parameters<typeof answer>[0] = {}, atMs = T): Promise<string> => {
  const t = target();
  await l.open(t, atMs);
  await l.confirm(t.batchId, answer(over), atMs);
  return t.batchId;
};

export interface LedgerCase {
  /** 시험 이름 뒤에 붙는 사례 글 */
  readonly name: string;
  run(store: PayoutApprovalStore): Promise<void>;
}

const REJECTION_SIBLINGS: readonly PayoutApprovalRecord['status'][] = ['PENDING_APPROVAL', 'APPROVED', 'EXECUTING', 'DONE', 'FAILED', 'EXPIRED'];

/** 사례마다 빈 원장·빈 승인 표로 시작한다 */
export const ledgerCases: readonly LedgerCase[] = [
  {
    name: 'open은 없으면 시도 1인 REQUESTED 행을 만들고 빈 칸은 비워 둔다',
    async run(store) {
      const l = ledgerOf(store);
      const t = target({ pg: 'PORTONE', approvalId: randomUUID() });
      const want: PlannedAttempt = {
        ...t,
        status: 'REQUESTED',
        attempts: 1,
        requestedAtMs: T,
        lastAttemptAtMs: T,
        lastError: null,
        confirmedAtMs: null,
        postponedPayoutDate: null,
        promoterIds: null,
        notifyRequired: false,
        notifyClaimedUntilMs: null,
        deliveredPromoterIds: [],
        alertedAtMs: null,
        notifiedAtMs: null,
      };
      expect(await l.open(t, T)).toEqual(want);
      expect(await l.listOpen(1_000)).toEqual([want]);
    },
  },
  {
    name: 'REQUESTED를 다시 open하면 시도만 늘고 모르기 시작한 시각은 그대로이며, 승인 ID는 새 값이 있을 때만 바뀐다',
    async run(store) {
      const l = ledgerOf(store);
      const t = target();
      const approvalId = randomUUID();
      await l.open(t, T);
      expect(await l.open({ ...t, approvalId }, T + 5 * MIN)).toMatchObject({ status: 'REQUESTED', attempts: 2, requestedAtMs: T, lastAttemptAtMs: T + 5 * MIN, approvalId });
      expect(await l.open(t, T + 10 * MIN)).toMatchObject({ status: 'REQUESTED', attempts: 3, requestedAtMs: T, lastAttemptAtMs: T + 10 * MIN, approvalId });
      expect(await l.listOpen(1_000)).toHaveLength(1);
    },
  },
  {
    name: 'unknown은 REQUESTED에만 실패 이름을 적고 확인·거절된 행은 바꾸지 않는다',
    async run(store) {
      const l = ledgerOf(store);
      const t = target();
      await l.open(t, T);
      for (const failure of ['NO_RESPONSE', 'UNAVAILABLE', 'REJECTED', 'BAD_REPLY'] as const) {
        await l.unknown(t.batchId, failure, T);
        expect(await openRow(l, t.batchId)).toMatchObject({ status: 'REQUESTED', attempts: 1, requestedAtMs: T, lastError: failure });
      }
      const done = await confirmed(l);
      await l.unknown(done, 'NO_RESPONSE', T + MIN);
      expect(await openRow(l, done)).toMatchObject({ status: 'CONFIRMED', lastError: null });
      const refused = target();
      await l.open(refused, T);
      await l.refuse(refused.batchId, T);
      await l.unknown(refused.batchId, 'NO_RESPONSE', T + MIN);
      expect(await openRow(l, refused.batchId)).toBeUndefined();
    },
  },
  {
    name: 'refuse는 REQUESTED만 닫고, 거절된 행을 다시 open하면 시도 1·새 시각의 REQUESTED가 된다',
    async run(store) {
      const l = ledgerOf(store);
      const t = target();
      await l.open(t, T);
      await l.open(t, T + MIN);
      await l.refuse(t.batchId, T + MIN);
      expect(await l.listOpen(1_000)).toEqual([]);
      expect(await l.open(t, T + 5 * MIN)).toMatchObject({ status: 'REQUESTED', attempts: 1, requestedAtMs: T + 5 * MIN, lastAttemptAtMs: T + 5 * MIN });
      // 이미 확인한 만료를 늦은 거절이 되돌리지 않는다
      const done = await confirmed(l);
      await l.refuse(done, T + 5 * MIN);
      expect(await openRow(l, done)).toMatchObject({ status: 'CONFIRMED', postponedPayoutDate: POSTPONED });
    },
  },
  {
    name: 'confirm은 처음 날짜·목록·시각만 남기고, 알림 책임은 참으로만 커지며, 실패 이름을 비운다',
    async run(store) {
      const l = ledgerOf(store);
      const t = target();
      await l.open(t, T);
      await l.unknown(t.batchId, 'NO_RESPONSE', T);
      await l.confirm(t.batchId, answer({ notifyRequired: false }), T + MIN);
      // 알림을 맡지 않은 확인 행은 열린 행이 아니다
      expect(await openRow(l, t.batchId)).toBeUndefined();
      await l.confirm(t.batchId, answer({ postponedPayoutDate: '2026-12-09', promoterIds: ['promoter-z'], notifyRequired: true }), T + 2 * MIN);
      const first = { status: 'CONFIRMED', confirmedAtMs: T + MIN, postponedPayoutDate: POSTPONED, promoterIds: ['promoter-a', 'promoter-b'], notifyRequired: true, lastError: null, notifiedAtMs: null };
      expect(await openRow(l, t.batchId)).toMatchObject(first);
      await l.confirm(t.batchId, answer({ notifyRequired: false }), T + 3 * MIN);
      expect(await openRow(l, t.batchId)).toMatchObject(first);
    },
  },
  {
    name: 'CONFIRMED를 다시 open해도 확인한 값은 그대로다',
    async run(store) {
      const l = ledgerOf(store);
      const batchId = await confirmed(l);
      const again = await l.open(target({ batchId, payoutDate: '2026-12-08' }), T + 5 * MIN);
      expect(again).toMatchObject({ status: 'CONFIRMED', confirmedAtMs: T, postponedPayoutDate: POSTPONED, promoterIds: ['promoter-a', 'promoter-b'], notifyRequired: true, requestedAtMs: T });
    },
  },
  {
    name: 'listOpen은 답을 모르는 행과 덜 보낸 행만 모르기 시작한 시각·묶음 ID 차례로 상한까지 준다',
    async run(store) {
      const l = ledgerOf(store);
      const [low, high] = [randomUUID(), randomUUID()].sort() as [string, string];
      await l.open(target({ batchId: high }), T + MIN);
      await l.open(target({ batchId: low }), T + MIN);
      const oldest = await confirmed(l, {}, T);
      // 열린 행이 아닌 셋: 거절, 알림을 맡지 않은 확인, 다 보낸 확인
      const refused = target();
      await l.open(refused, T - MIN);
      await l.refuse(refused.batchId, T - MIN);
      await confirmed(l, { notifyRequired: false }, T - MIN);
      const finished = await confirmed(l, { promoterIds: [] }, T - MIN);
      await l.recordAlerted(finished, T);
      expect(await l.finishDelivery(finished, T)).toBe(true);

      expect((await l.listOpen(1_000)).map((r) => r.batchId)).toEqual([oldest, low, high]);
      expect((await l.listOpen(2)).map((r) => r.batchId)).toEqual([oldest, low]);
    },
  },
  {
    name: 'claimDelivery는 덜 보낸 확인 행만 2분 동안 잡고, 1ms 전에는 못 잡고 정각에 다시 잡는다',
    async run(store) {
      const l = ledgerOf(store);
      const batchId = await confirmed(l);
      expect(await l.claimDelivery(batchId, T)).toMatchObject({ batchId, status: 'CONFIRMED', promoterIds: ['promoter-a', 'promoter-b'], deliveredPromoterIds: [], notifyClaimedUntilMs: T + CLAIM_MS });
      expect(await l.claimDelivery(batchId, T + CLAIM_MS - 1)).toBeUndefined();
      expect(await l.claimDelivery(batchId, T + CLAIM_MS)).toMatchObject({ batchId, notifyClaimedUntilMs: T + 2 * CLAIM_MS });

      // 잡을 수 없는 행: 없음, 답 모름, 알림을 맡지 않음
      const requested = target();
      await l.open(requested, T);
      expect(await l.claimDelivery(randomUUID(), T)).toBeUndefined();
      expect(await l.claimDelivery(requested.batchId, T)).toBeUndefined();
      expect(await l.claimDelivery(await confirmed(l, { notifyRequired: false }), T)).toBeUndefined();
    },
  },
  {
    name: '같은 행을 함께 잡으면 하나만 잡는다',
    async run(store) {
      const l = ledgerOf(store);
      const batchId = await confirmed(l);
      const got = await Promise.all(Array.from({ length: 8 }, () => l.claimDelivery(batchId, T)));
      expect(got.filter((r) => r !== undefined)).toHaveLength(1);
    },
  },
  {
    name: 'recordDelivered는 집합으로 더하고 recordAlerted는 처음 시각만 남긴다',
    async run(store) {
      const l = ledgerOf(store);
      const batchId = await confirmed(l);
      await l.recordDelivered(batchId, 'promoter-b');
      await l.recordDelivered(batchId, 'promoter-a');
      await l.recordDelivered(batchId, 'promoter-b');
      await l.recordAlerted(batchId, T + MIN);
      await l.recordAlerted(batchId, T + 2 * MIN);
      const row = (await openRow(l, batchId))!;
      expect([...row.deliveredPromoterIds].sort()).toEqual(['promoter-a', 'promoter-b']);
      expect(row.alertedAtMs).toBe(T + MIN);
    },
  },
  {
    name: 'recordDeliveryFailure는 실패 이름만 적고 잡은 시간을 놓지 않는다',
    async run(store) {
      const l = ledgerOf(store);
      const batchId = await confirmed(l);
      await l.claimDelivery(batchId, T);
      for (const failure of ['NOTIFY_FAILED', 'ALERT_FAILED'] as const) {
        await l.recordDeliveryFailure(batchId, failure);
        expect(await openRow(l, batchId)).toMatchObject({ status: 'CONFIRMED', lastError: failure, notifyClaimedUntilMs: T + CLAIM_MS, notifiedAtMs: null });
      }
      expect(await l.claimDelivery(batchId, T + 1)).toBeUndefined();
    },
  },
  {
    name: 'finishDelivery는 경보와 목록의 모든 판매자를 다시 세어 다 찼을 때만 끝낸다',
    async run(store) {
      const l = ledgerOf(store);
      const batchId = await confirmed(l);
      expect(await l.finishDelivery(batchId, T)).toBe(false);
      // 수는 둘로 같지만 목록의 promoter-b가 빠졌다(수만 세는 구현을 가린다)
      await l.recordDelivered(batchId, 'promoter-a');
      await l.recordDelivered(batchId, 'promoter-not-in-list');
      await l.recordAlerted(batchId, T);
      expect(await l.finishDelivery(batchId, T)).toBe(false);
      expect(await openRow(l, batchId)).toMatchObject({ notifiedAtMs: null });
      await l.recordDelivered(batchId, 'promoter-b');
      expect(await l.finishDelivery(batchId, T + MIN)).toBe(true);
      expect(await openRow(l, batchId)).toBeUndefined();
      expect(await l.claimDelivery(batchId, T + 10 * MIN)).toBeUndefined();

      // 알림은 다 갔지만 경보가 남았으면 끝이 아니다. 판매자가 없으면 경보만으로 끝난다
      const noAlert = await confirmed(l, { promoterIds: ['promoter-a'] });
      await l.recordDelivered(noAlert, 'promoter-a');
      expect(await l.finishDelivery(noAlert, T)).toBe(false);
      const alertOnly = await confirmed(l, { promoterIds: [] });
      await l.recordAlerted(alertOnly, T);
      expect(await l.finishDelivery(alertOnly, T)).toBe(true);
    },
  },
  {
    name: 'backlog는 답 모름과 덜 보냄을 따로 세고 가장 이른 시각을 준다',
    async run(store) {
      const l = ledgerOf(store);
      expect(await l.backlog()).toEqual({ unconfirmed: { count: 0, oldestAtMs: null }, undelivered: { count: 0, oldestAtMs: null } });
      const first = target();
      await l.open(target(), T + MIN);
      await l.open(first, T);
      // 다시 부르면 last_attempt_at만 늦어지고 머문 시간은 처음부터 센다
      await l.open(first, T + 20 * MIN);
      const late = target();
      await l.open(late, T - 30 * MIN);
      await l.confirm(late.batchId, answer(), T + 3 * MIN);
      await confirmed(l, { notifyRequired: false }, T - 60 * MIN);
      expect(await l.backlog()).toEqual({ unconfirmed: { count: 2, oldestAtMs: T }, undelivered: { count: 1, oldestAtMs: T + 3 * MIN } });
    },
  },
  {
    name: 'listUnapproved는 알림을 맡은 확인 행 가운데 미룬 지급일이 오늘과 같거나 뒤인 것만, 다 보낸 뒤에도 준다(F-06-3 NOTICE J-T47 ④)',
    async run(store) {
      const l = ledgerOf(store);
      const TODAY = '2026-12-02';
      expect(await l.listUnapproved(TODAY)).toEqual([]);
      const want: string[] = [];
      for (const notifyRequired of [true, false]) {
        for (const postponedPayoutDate of ['2026-12-01', TODAY, '2026-12-03', '2027-01-04']) {
          const batchId = await confirmed(l, { notifyRequired, postponedPayoutDate });
          if (notifyRequired && postponedPayoutDate >= TODAY) want.push(batchId);
        }
      }
      // 확인하지 않은 행은 들지 않는다: 답 모름, 거절
      await l.open(target(), T);
      const refused = target();
      await l.open(refused, T);
      await l.refuse(refused.batchId, T);
      // 다 보낸 행도 지급일이 지나기 전까지는 '지금 미뤄진 묶음'이다
      const finished = await confirmed(l, { promoterIds: [] });
      await l.recordAlerted(finished, T);
      expect(await l.finishDelivery(finished, T)).toBe(true);
      want.push(finished);

      const rows = await l.listUnapproved(TODAY);
      expect(rows.map((r) => r.batchId).sort()).toEqual([...want].sort());
      expect(rows.find((r) => r.batchId === finished)).toMatchObject({ status: 'CONFIRMED', pg: 'TOSS', payoutDate: PAYOUT_DATE, postponedPayoutDate: POSTPONED });
      expect((await l.listUnapproved('2027-01-05')).map((r) => r.batchId)).toEqual([]);
    },
  },
  {
    name: 'wasReleased는 그 묶음의 REJECTED 승인이 있을 때만 참이다',
    async run(store) {
      const planned = plannedStore(store);
      const rejected = approvalRow({ status: 'REJECTED' });
      await store.insert(rejected);
      expect(await planned.wasReleased(rejected.batchId)).toBe(true);
      expect(await planned.wasReleased(randomUUID())).toBe(false);
      for (const status of REJECTION_SIBLINGS) {
        const row = approvalRow({ status });
        await store.insert(row);
        expect({ status, released: await planned.wasReleased(row.batchId) }).toEqual({ status, released: false });
      }
    },
  },
  {
    name: 'listByBatch는 그 묶음의 모든 승인을 상태·바뀐 시각까지 그대로 주고, 없으면 빈 배열이다',
    async run(store) {
      const planned = plannedStore(store);
      const batchId = randomUUID();
      expect(await planned.listByBatch(batchId)).toEqual([]);
      const failed = approvalRow({ batchId, status: 'FAILED', failure: '지급을 시작하지 못했다', version: 3, updatedAt: new Date(T - MIN) });
      const executing = approvalRow({ batchId, status: 'EXECUTING', version: 2, updatedAt: new Date(T) });
      for (const row of [failed, executing, approvalRow({ status: 'DONE' })]) await store.insert(row);
      const byId = (rows: readonly PayoutApprovalRecord[]) => [...rows].sort((a, b) => a.approvalId.localeCompare(b.approvalId));
      expect(byId(await planned.listByBatch(batchId))).toEqual(byId([failed, executing]));
    },
  },
];
