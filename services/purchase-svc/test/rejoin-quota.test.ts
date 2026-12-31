// S-T47 탈퇴한 뒤 다시 가입해도 1인 한도가 이어진다(ADR-0633, POL-011). PostgreSQL 저장소는 test-int/withdrawn-buyers.int.test.ts.
import { randomUUID } from 'node:crypto';
import { fakeClock } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import { WithdrawalOrdersUnavailable } from '../src/modules/booking/domain/ports.js';
import { ProcessAccountWithdrawal } from '../src/modules/booking/application/process-account-withdrawal.js';
import { RecordingHoldAttempts } from '../src/modules/inventory/adapters/recording-hold-attempts.js';
import { MemoryPurchaseSessions } from '../src/modules/inventory/adapters/memory-purchase-sessions.js';
import { MemorySeatMap } from '../src/modules/inventory/adapters/memory-seat-map.js';
import { MemorySeatStore } from '../src/modules/inventory/adapters/memory-seat-store.js';
import { CachedPriorPurchases, PRIOR_PURCHASES_TTL_MS } from '../src/modules/inventory/application/cached-prior-purchases.js';
import { CheckPurchaseQuota } from '../src/modules/inventory/application/check-purchase-quota.js';
import { HoldSeats, type HoldCommand } from '../src/modules/inventory/application/hold-seats.js';
import { LinkWithdrawnBuyer, rejoinQuotaEnabled } from '../src/modules/inventory/application/link-withdrawn-buyer.js';
import { KEEP_AFTER_SALE_END_MS } from '../src/modules/inventory/domain/hold.js';
import type { PriorPurchase, WithdrawnBuyerLink } from '../src/modules/inventory/domain/withdrawn-buyer.js';

const NOW = Date.parse('2026-12-28T03:00:00.000Z');
const DAY = 86_400_000;
const EVENT = randomUUID();
const ENDED = randomUUID();
const OLD_ACCOUNT = randomUUID();
const NEW_ACCOUNT = randomUUID();
const PID = 'pid-person';
const SEATS = Array.from({ length: 6 }, (_, i) => ({ seatId: randomUUID(), index: i, tierId: 'R', sectionId: 'A', sectionIndex: 0, seatOffset: i }));

describe('S-T47 탈퇴할 때 남기는 연결', () => {
  function linking(bought: string[]) {
    const linked: { accountId: string; pids: readonly string[]; events: readonly WithdrawnBuyerLink[] }[] = [];
    const seatMap = new MemorySeatMap();
    seatMap.put({ eventId: EVENT, layoutVersion: 'v1', seatCount: 6, perAccountLimit: 4, saleEndsAtMs: NOW + DAY }, []);
    seatMap.put({ eventId: ENDED, layoutVersion: 'v1', seatCount: 6, perAccountLimit: 4, saleEndsAtMs: NOW }, []);
    let reads = 0;
    const uc = new LinkWithdrawnBuyer({
      store: { eventsBoughtBy: async () => (reads++, bought), link: async (i) => void linked.push(i) },
      seatMap,
      clock: fakeClock({ now: NOW }),
    });
    return { uc, linked, reads: () => reads };
  }

  test('S-T47 ① 산 표가 남은 회차 가운데 판매 중인 것만 판매 종료까지 남기고, 본인확인하지 않은 계정은 아무것도 남기지 않는다', async () => {
    const t = linking([EVENT, ENDED, randomUUID()]);
    await t.uc.run({ accountId: OLD_ACCOUNT, pids: [PID, 'pid-prev'] });
    expect(t.linked).toEqual([{ accountId: OLD_ACCOUNT, pids: [PID, 'pid-prev'], events: [{ eventId: EVENT, deleteAtMs: NOW + DAY }] }]);

    const unverified = linking([EVENT]);
    await unverified.uc.run({ accountId: OLD_ACCOUNT, pids: [] });
    expect([unverified.linked, unverified.reads()]).toEqual([[], 0]);
  });

  test('S-T47 ② 정리가 끝났을 때만 남기고, 남기지 못하면 탈퇴를 끝났다고 답하지 않는다', async () => {
    const calls: unknown[] = [];
    let open = [{ orderId: randomUUID(), status: 'CREATED' as const, amount: 1000 }];
    let fail = false;
    const withdrawal = new ProcessAccountWithdrawal({
      orders: { openOrdersOf: async () => open },
      deposits: { cancel: async () => 'CANCELLED' },
      clock: fakeClock({ now: NOW }),
      buyers: {
        run: async (i) => {
          if (fail) throw new Error('DB 장애');
          calls.push(i);
        },
      },
    });
    const run = () => withdrawal.run({ accountId: OLD_ACCOUNT, deadlineAtMs: Number.POSITIVE_INFINITY, pids: [PID] });
    expect((await run()).state).toBe('PENDING');
    expect(calls).toEqual([]);
    open = [];
    expect((await run()).state).toBe('DONE');
    expect(calls).toEqual([{ accountId: OLD_ACCOUNT, pids: [PID] }]);
    fail = true;
    await expect(run()).rejects.toBeInstanceOf(WithdrawalOrdersUnavailable);
  });
});

describe('S-T47 다시 가입한 계정의 한도', () => {
  async function world(rows: PriorPurchase[], limit = 4) {
    const clock = fakeClock({ now: NOW });
    const store = new MemorySeatStore(clock);
    const seatMap = new MemorySeatMap();
    const saleEndsAtMs = NOW + DAY;
    seatMap.put({ eventId: EVENT, layoutVersion: 'v1', seatCount: SEATS.length, perAccountLimit: limit, saleEndsAtMs }, SEATS);
    await store.openSale({ eventId: EVENT, seatCount: SEATS.length, keepUntilMs: saleEndsAtMs + KEEP_AFTER_SALE_END_MS });
    const sessions = new MemoryPurchaseSessions();
    sessions.open({ sessionId: 'ps', accountId: NEW_ACCOUNT, eventId: EVENT, journeyId: randomUUID(), loginSessionId: 'ls', key: Buffer.alloc(32, 1) });
    const attempts = new RecordingHoldAttempts();
    const prior = new CachedPriorPurchases({ store: { priorPurchasesOf: async () => rows }, clock, onError: () => undefined });
    const uc = new HoldSeats(store, seatMap, sessions, attempts, clock, undefined, undefined, undefined, seatMap, undefined, prior);
    const hold = (n: number, c: Partial<HoldCommand> = {}) =>
      uc.execute({ eventId: EVENT, accountId: NEW_ACCOUNT, purchaseSessionId: 'ps', pid: PID, idempotencyKey: randomUUID(), body: { seatIds: SEATS.slice(0, n).map((s) => s.seatId) }, ...c });
    return { hold, attempts, prior };
  }

  test('S-T47 ③ 앞 계정이 한도를 다 썼으면 한 장도 잡지 못하고, 일부만 썼으면 남은 만큼만 잡는다', async () => {
    const full = await world([{ pid: PID, accountId: OLD_ACCOUNT, used: 4 }]);
    await expect(full.hold(1)).rejects.toMatchObject({ code: 'QUOTA_EXCEEDED' });
    expect(full.attempts.records.map((r) => r.result)).toEqual(['LIMIT']);

    const partly = await world([{ pid: PID, accountId: OLD_ACCOUNT, used: 3 }]);
    await expect(partly.hold(2)).rejects.toMatchObject({ code: 'QUOTA_EXCEEDED' });
    expect((await partly.hold(1)).seatIds).toHaveLength(1);
  });

  test('S-T47 ④ 두 번 탈퇴했으면 앞 계정들을 더하고, 식별값 전환으로 같은 계정이 두 번 나와도 한 번만 세며, 다른 사람의 것은 세지 않는다', async () => {
    const t = await world([
      { pid: PID, accountId: OLD_ACCOUNT, used: 1 },
      { pid: 'pid-prev', accountId: OLD_ACCOUNT, used: 1 },
      { pid: PID, accountId: randomUUID(), used: 2 },
      { pid: 'pid-other', accountId: randomUUID(), used: 4 },
    ]);
    expect(await t.prior.countOf(EVENT, [PID, 'pid-prev'])).toBe(3);
    await expect(t.hold(2, { pidPrev: 'pid-prev' })).rejects.toMatchObject({ code: 'QUOTA_EXCEEDED' });
    expect(await t.prior.countOf(EVENT, [])).toBe(0);
  });

  test('S-T47 ⑤ 입장 확정 전의 한도 확인도 앞 계정으로 산 수를 더해 답한다', async () => {
    const check = new CheckPurchaseQuota({ config: async () => ({ perAccountLimit: 4 }), quotaUsed: async () => 1, prior: { countOf: async (_event, pids) => (pids.includes(PID) ? 3 : 0) } });
    expect(await check.run({ accountId: NEW_ACCOUNT, eventId: EVENT, pids: [PID] })).toEqual({ kind: 'OK', exhausted: true, limit: 4, used: 4 });
    expect(await check.run({ accountId: NEW_ACCOUNT, eventId: EVENT })).toMatchObject({ exhausted: false, used: 1 });
  });
});

describe('S-T47 ⑥ 앞 계정 목록 읽기', () => {
  test('S-T47 ⑥ 회차마다 한 번만 읽고, 30초가 지나면 답을 늦추지 않고 뒤에서 다시 읽으며, 읽지 못하면 아는 값을 쓴다', async () => {
    const clock = fakeClock({ now: NOW });
    let used = 2;
    let reads = 0;
    let broken = false;
    const errors: unknown[] = [];
    const prior = new CachedPriorPurchases({
      store: {
        priorPurchasesOf: async () => {
          reads++;
          if (broken) throw new Error('DB 장애');
          return [{ pid: PID, accountId: OLD_ACCOUNT, used }];
        },
      },
      clock,
      onError: (e) => void errors.push(e),
    });
    const settle = () => new Promise((resolve) => setImmediate(resolve));
    expect(await Promise.all([prior.countOf(EVENT, [PID]), prior.countOf(EVENT, [PID])])).toEqual([2, 2]);
    expect(reads).toBe(1);

    used = 1;
    clock.advance(PRIOR_PURCHASES_TTL_MS);
    expect(await prior.countOf(EVENT, [PID])).toBe(2);
    await settle();
    expect(await prior.countOf(EVENT, [PID])).toBe(1);

    broken = true;
    clock.advance(PRIOR_PURCHASES_TTL_MS);
    await prior.countOf(EVENT, [PID]);
    await settle();
    expect(await prior.countOf(EVENT, [PID])).toBe(1);
    expect(errors).toHaveLength(1);
    // 처음부터 읽지 못한 회차는 0이다: 모두의 판매를 멈추지 않는다
    expect(await prior.countOf(ENDED, [PID])).toBe(0);
  });

  test('S-T47 ⑥-1 한동안 아무도 묻지 않아 목록이 오래됐으면 옛 답을 쓰지 않고 새 목록을 기다린다', async () => {
    const clock = fakeClock({ now: NOW });
    let rows: PriorPurchase[] = [];
    let broken = false;
    const prior = new CachedPriorPurchases({
      store: {
        priorPurchasesOf: async () => {
          if (broken) throw new Error('DB 장애');
          return rows;
        },
      },
      clock,
      onError: () => undefined,
    });
    // 한산한 회차: 목록을 읽은 뒤 누군가 네 장을 양도하고 탈퇴했다가 한 시간 뒤 다시 가입해 첫 좌석을 잡는다
    expect(await prior.countOf(EVENT, [PID])).toBe(0);
    rows = [{ pid: PID, accountId: OLD_ACCOUNT, used: 4 }];
    clock.advance(60 * 60_000);
    expect(await prior.countOf(EVENT, [PID])).toBe(4);
    // 읽지 못하면 아는 값으로 답한다: 판매를 멈추지 않는다
    broken = true;
    clock.advance(60 * 60_000);
    expect(await prior.countOf(EVENT, [PID])).toBe(4);
  });

  test('S-T47 ⑦ 스위치가 없으면 local·ci·demo에서만 켜지고, 모르는 값이면 시작하지 않는다', () => {
    for (const env of ['local', 'ci', 'demo']) expect(rejoinQuotaEnabled({ PEAKET_ENV: env })).toBe(true);
    for (const env of ['staging', 'prod', undefined]) expect(rejoinQuotaEnabled({ PEAKET_ENV: env })).toBe(false);
    expect(rejoinQuotaEnabled({ PEAKET_ENV: 'prod', PEAKET_REJOIN_QUOTA: 'on' })).toBe(true);
    expect(rejoinQuotaEnabled({ PEAKET_ENV: 'local', PEAKET_REJOIN_QUOTA: 'off' })).toBe(false);
    expect(() => rejoinQuotaEnabled({ PEAKET_REJOIN_QUOTA: 'yes' })).toThrow('PEAKET_REJOIN_QUOTA');
  });
});
