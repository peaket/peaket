// 파트너 알림 원장(PartnerNoticeStore)의 공용 계약 사례(F-06-3-notice N-T38 C-14, 시험 담당, 2026-12-14). 계획 §2.1·§2.3·§4.1.
// 메모리(partner-notice-store.test.ts)와 실제 PostgreSQL(test-int/notify-partner.int.test.ts)이 같은 사례를 돈다(mock-policy '행동 짝').
// 정본: docs/data.md partner_notification·§5(기본 키·SKIP LOCKED와 임대), docs/security/asvs/notify.md v5.0.0-2.3.3(결과는 조건부 쓰기 하나).
import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import type { PartnerNotice, PartnerNoticeStore } from '../src/modules/notify/index.js';

const SEC = 1_000;
const T = Date.parse('2026-11-30T15:00:05+09:00');
const LEASE = 120 * SEC;
const at = (ms: number): Date => new Date(ms);

export interface PartnerNoticeFixture {
  readonly store: PartnerNoticeStore;
  /** 판매자 하나를 만들고 ID를 준다 */
  seller(email: string | null): Promise<string>;
}
export interface PartnerNoticeCase {
  readonly name: string;
  run(f: PartnerNoticeFixture): Promise<void>;
}

const inputOf = (promoterId: string) => ({
  dedupKey: `payout-postponed:${randomUUID()}:${promoterId}`,
  kind: 'PAYOUT_POSTPONED' as const,
  promoterId,
  vars: { payoutDate: '2026-12-02' },
  expiresAt: at(Date.parse('2026-12-03T00:00:00+09:00')),
});
const fresh = async (f: PartnerNoticeFixture, atMs = T): Promise<string> => {
  const input = inputOf(await f.seller('owner@seller.example'));
  expect(await f.store.insert(input, at(atMs))).toBe(true);
  return input.dedupKey;
};
const keys = (rows: readonly PartnerNotice[]): string[] => rows.map((r) => r.dedupKey).sort();
const SENT = { status: 'SENT', attempts: 1, nextAttemptAt: at(T), lastError: null, providerMessageId: 'ses-1', finishedAt: at(T + SEC) } as const;
const ONE_RETRY = { status: 'RETRYING', attempts: 1, nextAttemptAt: at(T + 60 * SEC), lastError: 'retryable', providerMessageId: null, finishedAt: null } as const;

/** 사례마다 빈 원장으로 시작한다 */
export const partnerNoticeCases: readonly PartnerNoticeCase[] = [
  {
    name: 'insert는 처음 한 번만 행을 만들고, 같은 열쇠는 값도 상태도 바꾸지 않는다',
    async run(f) {
      const input = inputOf(await f.seller('owner@seller.example'));
      expect(await f.store.insert(input, at(T))).toBe(true);
      const want: PartnerNotice = { ...input, status: 'PENDING', attempts: 0, nextAttemptAt: at(T), leaseUntil: null, lastError: null, providerMessageId: null, createdAt: at(T), finishedAt: null };
      expect(await f.store.find(input.dedupKey)).toEqual(want);
      const again = { ...input, vars: { payoutDate: '2026-12-09' }, expiresAt: at(T + 1) };
      expect(await f.store.insert(again, at(T + SEC))).toBe(false);
      expect(await f.store.find(input.dedupKey)).toEqual(want);

      const [leased] = await f.store.leaseDue(at(T), 10, LEASE);
      expect(await f.store.record(leased!, SENT)).toBe(true);
      const sent = await f.store.find(input.dedupKey);
      expect(await f.store.insert(again, at(T + 2 * SEC))).toBe(false);
      expect(await f.store.find(input.dedupKey)).toEqual(sent);
      expect(await f.store.find('payout-postponed:none')).toBeUndefined();
    },
  },
  {
    name: 'promoterEmail은 지금 값을 주고, 비어 있는 판매자와 없는 판매자를 가른다',
    async run(f) {
      expect(await f.store.promoterEmail(await f.seller('owner@seller.example'))).toEqual({ email: 'owner@seller.example' });
      expect(await f.store.promoterEmail(await f.seller(null))).toEqual({ email: null });
      expect(await f.store.promoterEmail(randomUUID())).toBeUndefined();
    },
  },
  {
    name: 'leaseDue는 보낼 때가 된 열린 행만 상한까지 임대하고, 임대가 끝나기 전에는 다시 주지 않는다',
    async run(f) {
      const [a, b, c] = [await fresh(f), await fresh(f), await fresh(f, T + 60 * SEC)];
      expect(await f.store.leaseDue(at(T - 1), 10, LEASE)).toEqual([]);
      const first = await f.store.leaseDue(at(T), 1, LEASE);
      expect(first).toHaveLength(1);
      expect(first[0]).toMatchObject({ status: 'PENDING', attempts: 0, leaseUntil: at(T + LEASE) });
      const second = await f.store.leaseDue(at(T), 10, LEASE);
      expect(keys([...first, ...second])).toEqual([a, b].sort());
      expect(keys(await f.store.leaseDue(at(T + LEASE - 1), 10, LEASE))).toEqual([c]);
      // 워커가 죽어 결과를 적지 못한 행은 임대가 끝난 정각에 다시 집힌다
      expect(keys(await f.store.leaseDue(at(T + LEASE), 10, LEASE))).toEqual([a, b].sort());
    },
  },
  {
    name: 'record는 결과를 적고 임대를 놓으며, 다시 보낼 행은 그 시각부터만 집히고 끝난 행은 집히지 않는다',
    async run(f) {
      const retry = await fresh(f);
      const [leased] = await f.store.leaseDue(at(T), 10, LEASE);
      expect(await f.store.record(leased!, ONE_RETRY)).toBe(true);
      expect(await f.store.find(retry)).toMatchObject({ ...ONE_RETRY, leaseUntil: null, createdAt: at(T) });
      expect(await f.store.leaseDue(at(T + 60 * SEC - 1), 10, LEASE)).toEqual([]);
      const [again] = await f.store.leaseDue(at(T + 60 * SEC), 10, LEASE);
      expect(again).toMatchObject({ dedupKey: retry, attempts: 1 });
      expect(await f.store.record(again!, { ...SENT, attempts: 2 })).toBe(true);
      expect(await f.store.find(retry)).toMatchObject({ status: 'SENT', attempts: 2, leaseUntil: null, providerMessageId: 'ses-1', finishedAt: at(T + SEC) });

      for (const status of ['DEAD', 'EXPIRED'] as const) {
        const key = await fresh(f);
        const [row] = await f.store.leaseDue(at(T), 10, LEASE);
        expect(row!.dedupKey).toBe(key);
        expect(await f.store.record(row!, { ...SENT, status, providerMessageId: null })).toBe(true);
        expect(await f.store.find(key)).toMatchObject({ status, leaseUntil: null, finishedAt: at(T + SEC) });
      }
      expect(await f.store.leaseDue(at(T + 1_000 * LEASE), 10, LEASE)).toEqual([]);
    },
  },
  {
    name: '임대를 잃은 워커의 늦은 결과는 다른 워커가 잡았거나 끝낸 행을 바꾸지 않는다',
    async run(f) {
      const key = await fresh(f);
      const [slow] = await f.store.leaseDue(at(T), 10, LEASE);
      const [quick] = await f.store.leaseDue(at(T + LEASE), 10, LEASE);
      expect(quick!.dedupKey).toBe(key);
      expect(await f.store.record(slow!, ONE_RETRY)).toBe(false);
      expect(await f.store.find(key)).toMatchObject({ status: 'PENDING', leaseUntil: at(T + 2 * LEASE) });
      expect(await f.store.record(quick!, SENT)).toBe(true);
      const done = await f.store.find(key);
      expect(await f.store.record(slow!, ONE_RETRY)).toBe(false);
      expect(await f.store.find(key)).toEqual(done);
    },
  },
  {
    name: '함께 집어도 한 행은 한쪽에만 간다',
    async run(f) {
      const all = [await fresh(f), await fresh(f), await fresh(f), await fresh(f), await fresh(f)];
      const got = (await Promise.all(Array.from({ length: 4 }, () => f.store.leaseDue(at(T), 2, LEASE)))).flat();
      expect(new Set(keys(got)).size).toBe(got.length);
      expect(keys([...got, ...(await f.store.leaseDue(at(T), 10, LEASE))])).toEqual([...all].sort());
    },
  },
  {
    name: 'backlog는 처리 중인 가장 오래된 행을 만든 시각과, 24시간 안에 DEAD·EXPIRED로 끝난 수를 준다',
    async run(f) {
      const DAY = 24 * 3_600 * SEC;
      expect(await f.store.backlog(at(T))).toEqual({ oldestOpenAt: null, undelivered: 0 });
      for (const [status, finishedAt] of [['DEAD', T], ['EXPIRED', T + 60 * SEC], ['SENT', T + 60 * SEC]] as const) {
        await fresh(f);
        const [row] = await f.store.leaseDue(at(T), 10, LEASE);
        expect(await f.store.record(row!, { ...SENT, status, finishedAt: at(finishedAt) })).toBe(true);
      }
      await fresh(f, T + 30 * SEC);
      await fresh(f, T + 20 * SEC);
      expect(await f.store.backlog(at(T + 60 * SEC))).toEqual({ oldestOpenAt: at(T + 20 * SEC), undelivered: 2 });
      expect(await f.store.backlog(at(T + DAY + 30 * SEC))).toMatchObject({ undelivered: 1 });
      expect(await f.store.backlog(at(T + DAY + 61 * SEC))).toMatchObject({ undelivered: 0 });
    },
  },
];
