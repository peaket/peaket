// F-06-3 IR-02 U-20: 답을 모르거나 덜 보낸 만료의 지표(시험 담당, 2026-12-14). 계획 §2.6·§4.2.
// 정본: docs/features/settlement.md §11 `ops_payout_expiry_open{state}`·`ops_payout_expiry_open_oldest_seconds{state}`, docs/observability.md 정산 지급 신호.
// 원천은 진짜 메모리 원장(MemoryPayoutApprovalStore.expiry)이다. 등록 방법은 PromDataRequestSignals와 같다(register(registry), now·onError 주입).
// main.ts가 등록하는지는 payout-expiry-main-wiring.test.ts가 본다.
import { PlatformMetrics, validateMetricRegistry } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import { MemoryPayoutApprovalStore, PromPayoutExpirySignals } from '../src/modules/payouts/index.js';
import { DUE, KST, ledgerOf, PAYOUT_DATE, type PlannedLedger, POSTPONED } from './payout-expiry-unknown-support.js';

const MIN = 60_000;
const id = (n: number): string => `00000000-0000-4000-8000-00000000000${n}`;
const attempt = (n: number) => ({ batchId: id(n), approvalId: null, pg: 'TOSS' as const, payoutDate: PAYOUT_DATE });

const stage = (source: Pick<PlannedLedger, 'backlog' | 'listUnapproved'>) => {
  expect(PromPayoutExpirySignals, 'payouts/index.ts가 PromPayoutExpirySignals를 내보내지 않는다').toBeTypeOf('function');
  let wall = DUE;
  const errors: unknown[] = [];
  const registry = new PlatformMetrics('ops-svc').registry;
  new PromPayoutExpirySignals(source, { now: () => wall, onError: (e: unknown) => errors.push(e) }).register(registry);
  return {
    errors,
    registry,
    at: (ms: number) => {
      wall = ms;
    },
    /** 이 묶음의 지표 줄만(이름표 포함 전체 글자) */
    scrape: async (): Promise<string[]> => (await registry.metrics()).split('\n').filter((l) => l.startsWith('ops_payout_expiry_')).sort(),
    /** settlement_batch_unapproved 줄만(F-06-3-notice) */
    unapproved: async (): Promise<string[]> => (await registry.metrics()).split('\n').filter((l) => l.startsWith('settlement_batch_unapproved')).sort(),
  };
};
const lines = (unconfirmed: [count: number, seconds: number], undelivered: [count: number, seconds: number]): string[] =>
  [
    `ops_payout_expiry_open{state="unconfirmed"} ${unconfirmed[0]}`,
    `ops_payout_expiry_open{state="undelivered"} ${undelivered[0]}`,
    `ops_payout_expiry_open_oldest_seconds{state="unconfirmed"} ${unconfirmed[1]}`,
    `ops_payout_expiry_open_oldest_seconds{state="undelivered"} ${undelivered[1]}`,
  ].sort();

const confirm = (l: PlannedLedger, n: number, atMs: number) => l.confirm(id(n), { postponedPayoutDate: POSTPONED, promoterIds: ['promoter-a'], notifyRequired: true }, atMs);

describe('F-06-3 IR-02 만료 밀림 지표', () => {
  test('F-06-3 IR-02 J-T44 ⑦ U-20 열린 행이 없으면 이름표 두 값의 수와 나이가 모두 0이다', async () => {
    const s = stage(ledgerOf(new MemoryPayoutApprovalStore()));
    expect(await s.scrape()).toEqual(lines([0, 0], [0, 0]));
    expect(validateMetricRegistry(s.registry)).toEqual([]);
    expect(s.errors).toEqual([]);
  });

  test('F-06-3 IR-02 J-T44 ⑦ U-20 답 모름은 모르기 시작한 시각부터, 덜 보냄은 확인한 시각부터 가장 오래된 것의 나이를 낸다', async () => {
    const l = ledgerOf(new MemoryPayoutApprovalStore());
    const s = stage(l);
    await l.open(attempt(1), DUE);
    await l.open(attempt(2), DUE + 5 * MIN);
    // 다시 물어도 나이는 처음부터 센다(requested_at을 새로 쓰면 경보가 영영 울리지 않는다)
    await l.open(attempt(1), DUE + 5 * MIN);
    await l.open(attempt(1), DUE + 10 * MIN);
    await l.open(attempt(3), DUE);
    await confirm(l, 3, DUE + 10 * MIN);

    s.at(DUE + 15 * MIN + 1_000);
    expect(await s.scrape()).toEqual(lines([2, 901], [1, 301]));

    // 확인되면 답 모름에서 빠져 덜 보냄으로 옮겨 가고, 다 보내면 0으로 돌아온다
    for (const n of [1, 2]) await confirm(l, n, DUE + 16 * MIN);
    for (const n of [1, 2, 3]) {
      await l.recordDelivered(id(n), 'promoter-a');
      await l.recordAlerted(id(n), DUE + 16 * MIN);
    }
    s.at(DUE + 17 * MIN);
    expect(await s.scrape()).toEqual(lines([0, 0], [3, 420]));
    for (const n of [1, 2, 3]) expect(await l.finishDelivery(id(n), DUE + 17 * MIN)).toBe(true);
    s.at(DUE + 18 * MIN);
    expect(await s.scrape()).toEqual(lines([0, 0], [0, 0]));
    expect(s.errors).toEqual([]);
  });

  test('F-06-3 IR-02 J-T44 ⑦ U-20 한 번 긁을 때 원장을 한 번만 읽고, 읽지 못하면 직전 값을 둔 채 onError를 부른다', async () => {
    const l = ledgerOf(new MemoryPayoutApprovalStore());
    let reads = 0;
    let failing = false;
    const s = stage({
      backlog: async () => {
        reads += 1;
        if (failing) throw new Error('원장을 읽지 못했다(시험 주입)');
        return l.backlog();
      },
      listUnapproved: (today) => l.listUnapproved(today),
    });
    await l.open(attempt(1), DUE);
    s.at(DUE + MIN);
    const before = lines([1, 60], [0, 0]);
    expect(await s.scrape()).toEqual(before);
    expect(reads).toBe(1);

    failing = true;
    s.at(DUE + 2 * MIN);
    expect(await s.scrape()).toEqual(before);
    expect(s.errors).toHaveLength(1);

    failing = false;
    s.at(DUE + 3 * MIN);
    expect(await s.scrape()).toEqual(lines([1, 180], [0, 0]));
    expect(s.errors).toHaveLength(1);
  });
});

describe('F-06-3 NOTICE 승인되지 않아 미뤄진 묶음 수', () => {
  const postponed = async (l: PlannedLedger, n: number, o: { pg?: 'TOSS' | 'PORTONE'; date?: string; notifyRequired?: boolean } = {}) => {
    await l.open({ ...attempt(n), pg: o.pg ?? 'TOSS' }, DUE);
    await l.confirm(id(n), { postponedPayoutDate: o.date ?? POSTPONED, promoterIds: ['promoter-a'], notifyRequired: o.notifyRequired ?? true }, DUE);
  };
  const counts = (toss: number, portone: number) => [`settlement_batch_unapproved{pg="PORTONE"} ${portone}`, `settlement_batch_unapproved{pg="TOSS"} ${toss}`];

  test('F-06-3 NOTICE J-T47 ⑤ O-11 두 결제사를 늘 내고(없으면 0) 이름표는 pg뿐이다', async () => {
    const l = ledgerOf(new MemoryPayoutApprovalStore());
    const empty = stage(l);
    expect(await empty.unapproved()).toEqual(counts(0, 0));
    expect(validateMetricRegistry(empty.registry)).toEqual([]);

    await postponed(l, 1);
    await postponed(l, 2);
    await postponed(l, 3, { notifyRequired: false });
    const s = stage(l);
    expect(await s.unapproved()).toEqual(counts(2, 0));
    await postponed(l, 4, { pg: 'PORTONE' });
    expect(await stage(l).unapproved()).toEqual(counts(2, 1));
    expect(s.errors).toEqual([]);
  });

  test('F-06-3 NOTICE J-T47 ⑤ O-11 미룬 지급일의 KST 끝까지 세고 다음 날 0시부터 세지 않는다', async () => {
    const l = ledgerOf(new MemoryPayoutApprovalStore());
    await postponed(l, 1);
    await postponed(l, 2, { pg: 'PORTONE', date: '2026-12-03' });
    const at = async (local: string) => {
      const s = stage(l);
      s.at(KST(local));
      return s.unapproved();
    };
    expect(await at('2026-12-02T00:00:00')).toEqual(counts(1, 1));
    expect(await at('2026-12-02T23:59:59.999')).toEqual(counts(1, 1));
    expect(await at('2026-12-03T00:00:00')).toEqual(counts(0, 1));
    expect(await at('2026-12-04T00:00:00')).toEqual(counts(0, 0));
  });

  test('F-06-3 NOTICE J-T47 ⑤ O-11 목록을 읽지 못하면 0으로 떨어뜨리지 않고 직전 값을 두며 onError를 부른다', async () => {
    const l = ledgerOf(new MemoryPayoutApprovalStore());
    await postponed(l, 1);
    let failing = false;
    const s = stage({
      backlog: () => l.backlog(),
      listUnapproved: async (today) => {
        if (failing) throw new Error('원장을 읽지 못했다(시험 주입)');
        return l.listUnapproved(today);
      },
    });
    expect(await s.unapproved()).toEqual(counts(1, 0));
    failing = true;
    s.at(DUE + MIN);
    expect(await s.unapproved()).toEqual(counts(1, 0));
    expect(s.errors.length).toBeGreaterThan(0);
  });
});
