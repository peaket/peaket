// F-06-3 IR-02 U-20: 답을 모르거나 덜 보낸 만료의 지표(시험 담당, 2026-12-14). 계획 §2.6·§4.2.
// 정본: docs/features/settlement.md §11 `ops_payout_expiry_open{state}`·`ops_payout_expiry_open_oldest_seconds{state}`, docs/observability.md 정산 지급 신호.
// 원천은 진짜 메모리 원장(MemoryPayoutApprovalStore.expiry)이다. 등록 방법은 PromDataRequestSignals와 같다(register(registry), now·onError 주입).
// main.ts가 등록하는지는 payout-expiry-main-wiring.test.ts가 본다.
import { PlatformMetrics, validateMetricRegistry } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import { MemoryPayoutApprovalStore, PromPayoutExpirySignals } from '../src/modules/payouts/index.js';
import { DUE, ledgerOf, PAYOUT_DATE, type PlannedBacklog, type PlannedLedger, POSTPONED } from './payout-expiry-unknown-support.js';

const MIN = 60_000;
const id = (n: number): string => `00000000-0000-4000-8000-00000000000${n}`;
const attempt = (n: number) => ({ batchId: id(n), approvalId: null, pg: 'TOSS' as const, payoutDate: PAYOUT_DATE });

const stage = (source: { backlog(): Promise<PlannedBacklog> }) => {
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
