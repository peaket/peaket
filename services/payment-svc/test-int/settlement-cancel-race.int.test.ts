// FIX-payout-cancel-race J-T46: 지급 실행과 회차 취소가 겹쳐도 같은 돈이 두 번 나가지 않는다(시험 담당, 2026-12-14). 계획 §5.2.
// 정본: docs/features/settlement.md §5.3 '보내는 중인 정산건'·§13 J-T46, docs/data.md §5, ADR-0466.
// Docker 엔진이 필요하다(실제 PostgreSQL 18). 무대와 공통 단언은 settlement-cancel-race-support.ts다.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { intentCases, planned } from '../test/settlement-payout-intent-contract.js';
import { aroundNext, pauseBefore } from '../test/support/gate.js';
import { expectNoDeadlock, type Outcome, raceBehind, settle } from './lock-race.js';
import { APP_A, APP_B, CancelRaceStage, PAYOUT, PAYOUT_DATE, RECALCULATED, TICK, UNKNOWN_FOR, type World } from './settlement-cancel-race-support.js';

const CREATE = 'POST /platform/transfers/manual';
const LOOKUP = 'GET /platform/transfers/{id}';
const CANCEL = 'DELETE /platform/transfers/{id}';
const PAYOUTS = /^\/v2\/payouts$/;

const g = new CancelRaceStage();
beforeAll(() => g.start(), 180_000);
afterAll(() => g.stop());
beforeEach(() => g.reset());

const conflict: Outcome<never> = { ok: false, error: expect.objectContaining({ status: 409, slug: 'settlement-state-conflict' }) };
/** 보류 열기의 답: 그 정산서를 아직 빼지 못해 다시 하기에 남겼다 */
const retrying = (w: World) => ({ ok: true, value: expect.objectContaining({ held: [], skipped: [], retrying: [w.statementId] }) });

describe('FIX-payout-cancel-race J-T46 끝까지: 취소된 회차의 돈은 최신 판 하나로만 나간다', () => {
  /** 겹침 하나를 만들고 두 쪽이 모두 끝날 때까지 간다. 끝이 성공인지 거절인지는 여기서 보지 않는다 */
  const overlaps: readonly { name: string; pg: World['pg']; run: (w: World) => Promise<readonly Outcome<unknown>[]> }[] = [
    {
      name: 'P-01 포트원 정산건 요청이 나가 있는 동안 회차가 취소됨',
      pg: 'PORTONE',
      run: async (w) => {
        const door = g.portone.gate(CREATE, 'before');
        const exec = g.execute(g.a, w);
        await door.reached(exec.outcome);
        const hold = await g.openHold(g.b, w).outcome;
        door.open();
        return [await exec.outcome, hold];
      },
    },
    {
      name: 'T-01 다시 계산이 지급 건 0개를 읽은 뒤 토스 실행이 지급 건을 넣고 요청을 보내는 중',
      pg: 'TOSS',
      run: async (w) => {
        const beforeWrite = pauseBefore(g.b.store, 'writePayoutChanges');
        const hold = g.openHold(g.b, w);
        await beforeWrite.reached(hold.outcome);
        const door = g.toss.gate('POST', PAYOUTS, 'before');
        const exec = g.execute(g.a, w);
        await door.reached(exec.outcome);
        beforeWrite.open();
        const held = await hold.outcome;
        door.open();
        return [await exec.outcome, held];
      },
    },
    {
      name: 'T-02 다시 계산이 빼는 쓰기 안에서 멈춘 동안 토스 실행이 들어옴',
      pg: 'TOSS',
      run: async (w) => {
        await g.holdStatement(w.statementId);
        const hold = g.openHold(g.b, w);
        await g.untilWaiting(APP_B);
        const exec = g.execute(g.a, w);
        await g.untilWaiting(APP_A, exec.ended);
        await g.release();
        return [await exec.outcome, await hold.outcome];
      },
    },
    {
      name: 'S-03 보류가 끝나는 동안 사람이 실패한 지급 건을 다시 보냄',
      pg: 'TOSS',
      run: async (w) => {
        const payoutId = await g.seedFailed(w);
        const outcomes = await g.holdThenRetry(w, payoutId);
        await g.a.settlements.submitDueBatches();
        return outcomes;
      },
    },
  ];

  test.each(overlaps.map((o) => [o.name, o] as const))('FIX-payout-cancel-race J-T46 %s: 환불이 끝나고 새 판을 지급까지 마쳐도 옛 판의 지급이 살아 있지 않다 [ASVS v5.0.0-2.3.4]', async (_name, { pg, run }) => {
    const w = await g.world({ pg });
    expectNoDeadlock(await run(w));
    // 답을 모르는 시간이 지난 뒤의 tick 둘이면 다시 하기가 모두 끝난다
    for (let i = 0; i < 2; i += 1) {
      g.advance(TICK);
      await g.retry();
    }
    await g.complete(w);
    await g.payLatest(w);

    expect((await g.versions(w)).map((v) => [v.revision, v.status, v.payout_amount])).toEqual([
      [1, 'SUPERSEDED', expect.any(Number)],
      [2, 'SCHEDULED', RECALCULATED],
    ]);
    await g.oneLiveVersion(w);
  });
});

describe('FIX-payout-cancel-race J-T46 ① 포트원 정산건 요청이 나가 있는 동안', () => {
  test('FIX-payout-cancel-race J-T46 ① P-01 정산건 요청이 나가 있는 동안 회차가 취소돼도 정산서를 빼지 않고, 답이 온 뒤 취소하고 나서 보류와 새 판을 만든다 [ASVS v5.0.0-2.3.4]', async () => {
    const w = await g.world({ pg: 'PORTONE' });
    const door = g.portone.gate(CREATE, 'before');
    const exec = g.execute(g.a, w);
    await door.reached(exec.outcome);

    expect(await g.openHold(g.b, w).outcome).toEqual(retrying(w));
    expect(await g.statementOf(w.statementId)).toEqual({ status: 'CONFIRMED', hold_reason: null, payout_batch_id: w.batchId });
    expect(await g.payoutsOf(w.statementId)).toEqual([expect.objectContaining({ status: 'REQUESTED', pg_payout_id: null })]);

    door.open();
    expect(await exec.outcome).toEqual({ ok: true, value: expect.objectContaining({ status: 'SUBMITTED' }) });
    expect(await g.statementOf(w.statementId)).toMatchObject({ status: 'SCHEDULED' });
    expect(await g.payoutsOf(w.statementId)).toEqual([expect.objectContaining({ status: 'REQUESTED', pg_payout_id: w.statementId })]);

    g.advance(TICK);
    expect(await g.retry()).toEqual({ retried: 1, pending: 1 });
    expect(g.portone.transfers.get(w.statementId)?.status).toBe('CANCELLED');
    expect(await g.statementOf(w.statementId)).toMatchObject({ status: 'HELD', hold_reason: 'RECALCULATION' });
    expect((await g.payoutsOf(w.statementId)).map((p) => p.status)).toEqual(['CANCELED']);

    expect(await g.complete(w)).toMatchObject({ state: 'DONE' });
    expect((await g.versions(w)).map((v) => [v.revision, v.status])).toEqual([[1, 'SUPERSEDED'], [2, 'NOTIFIED']]);
    await g.oneLiveVersion(w);
  });
});

describe('FIX-payout-cancel-race J-T46 ① 포트원 플랫폼이 꺼진 조립', () => {
  test('FIX-payout-cancel-race J-T46 ① N-05 지급 건만 적고 죽은 정산서는 시간이 지나도 빼지 않고, 다시 실행해 예약된 뒤에 보류와 새 판을 만든다 [ASVS v5.0.0-2.3.4]', async () => {
    const w = await g.world({ pg: 'PORTONE' });
    const [a, b] = g.consolePods();
    const startedAt = new Date(g.clock.now());
    aroundNext(planned(a.store), 'startPayouts', async (call) => {
      await call();
      throw new Error('지급 건을 적은 뒤 프로세스가 죽었다(시험 주입)');
    });
    expect((await g.execute(a, w).outcome).ok).toBe(false);
    const stuck = async () => {
      expect(await g.statementOf(w.statementId)).toEqual({ status: 'CONFIRMED', hold_reason: null, payout_batch_id: w.batchId });
      expect((await g.payoutsOf(w.statementId)).map((p) => [p.status, p.pg_payout_id])).toEqual([['REQUESTED', null]]);
    };
    expect(await g.openHold(b, w).outcome).toEqual(retrying(w));
    await stuck();
    g.at(startedAt, 60 * 60_000);
    expect(await g.retry(b)).toEqual({ retried: 0, pending: 1 });
    expect(await g.complete(w, b)).toMatchObject({ state: 'PENDING', retrying: [w.statementId] });
    await stuck();
    expect(await g.versions(w)).toHaveLength(1);

    expect((await g.execute(a, w).outcome).ok).toBe(true);
    expect(await g.statementOf(w.statementId)).toMatchObject({ status: 'SCHEDULED' });
    // 보류를 쓴 바퀴와 새 판을 만드는 바퀴가 나뉘어도 된다
    for (let i = 0; i < 2; i += 1) {
      g.advance(TICK);
      await g.retry(b);
    }
    expect((await g.versions(w)).map((v) => [v.revision, v.status])).toEqual([[1, 'SUPERSEDED'], [2, 'NOTIFIED']]);
    expect((await g.payoutsOf(w.statementId)).map((p) => p.status)).toEqual(['CANCELED']);
    expect(g.portone.requests).toEqual([]);
  });
});

describe('FIX-payout-cancel-race J-T46 ④ 토스 지급 건 넣기와 묶음 빼기', () => {
  test('FIX-payout-cancel-race J-T46 ④ T-01 지급 건을 넣고 토스로 보내는 중이면, 지급 건이 없던 때를 읽은 다시 계산은 빼지 못하고 다시 하기에 남는다 [ASVS v5.0.0-2.3.4]', async () => {
    const w = await g.world({ pg: 'TOSS' });
    const beforeWrite = pauseBefore(g.b.store, 'writePayoutChanges');
    const hold = g.openHold(g.b, w);
    await beforeWrite.reached(hold.outcome);
    const door = g.toss.gate('POST', PAYOUTS, 'before');
    const exec = g.execute(g.a, w);
    await door.reached(exec.outcome);
    expect(await g.statementOf(w.statementId)).toMatchObject({ status: 'CONFIRMED' });

    beforeWrite.open();
    expect(await hold.outcome).toEqual(retrying(w));
    expect(await g.statementOf(w.statementId)).toEqual({ status: 'CONFIRMED', hold_reason: null, payout_batch_id: w.batchId });

    door.open();
    expect(await exec.outcome).toEqual({ ok: true, value: expect.objectContaining({ status: 'SUBMITTED' }) });
    expect(g.toss.calls('POST', PAYOUTS)).toHaveLength(1);
    expect(await g.statementOf(w.statementId)).toMatchObject({ status: 'SCHEDULED' });
  });

  test('FIX-payout-cancel-race J-T46 ④ T-01 실행이 끝까지 간 뒤에 빼려는 다시 계산도 지고, 다음 tick이 예약을 취소하고 나서 새 판을 하나 만든다 [ASVS v5.0.0-2.3.4]', async () => {
    const w = await g.world({ pg: 'TOSS' });
    const beforeWrite = pauseBefore(g.b.store, 'writePayoutChanges');
    const hold = g.openHold(g.b, w);
    await beforeWrite.reached(hold.outcome);
    expect(await g.execute(g.a, w).outcome).toEqual({ ok: true, value: expect.objectContaining({ status: 'SUBMITTED' }) });
    beforeWrite.open();
    expect(await hold.outcome).toEqual(retrying(w));
    expect(await g.statementOf(w.statementId)).toMatchObject({ status: 'SCHEDULED' });

    g.advance(TICK);
    await g.retry();
    expect([...g.toss.payouts.values()].map((p) => p.status)).toEqual(['CANCELED']);
    expect(await g.statementOf(w.statementId)).toMatchObject({ status: 'HELD' });
    expect(await g.complete(w)).toMatchObject({ state: 'DONE' });
    expect((await g.versions(w)).map((v) => [v.revision, v.status])).toEqual([[1, 'SUPERSEDED'], [2, 'NOTIFIED']]);
    expect(g.toss.calls('POST', PAYOUTS)).toHaveLength(1);
    await g.oneLiveVersion(w);
  });

  test('FIX-payout-cancel-race J-T46 ④ T-02 묶음 빼기가 먼저면 토스 실행은 409이고 지급 건도 토스 요청도 없다 [ASVS v5.0.0-2.3.4]', async () => {
    const w = await g.world({ pg: 'TOSS' });
    await g.holdStatement(w.statementId);
    const hold = g.openHold(g.b, w);
    await g.untilWaiting(APP_B);
    const exec = g.execute(g.a, w);
    await g.untilWaiting(APP_A, exec.ended);
    await g.release();

    const outcomes = [await exec.outcome, await hold.outcome] as const;
    expectNoDeadlock(outcomes);
    expect(outcomes[1]).toEqual({ ok: true, value: expect.objectContaining({ held: [w.statementId], retrying: [] }) });
    expect(outcomes[0]).toEqual(conflict);
    expect(g.toss.calls('POST', PAYOUTS)).toEqual([]);
    expect(await g.payoutsOf(w.statementId)).toEqual([]);
    expect(await g.statementOf(w.statementId)).toEqual({ status: 'HELD', hold_reason: 'RECALCULATION', payout_batch_id: null });
    expect(await g.q('select total_amount::int as total, statement_count as n from payout_batch where id = $1', [w.batchId])).toEqual([{ total: 0, n: 0 }]);
    await g.oneLiveVersion(w);
  });
});

describe('FIX-payout-cancel-race J-T46 ④ 토스 실행이 겹칠 때', () => {
  test('FIX-payout-cancel-race J-T46 ④ T-03 지문을 확인한 뒤 지급 건을 적기 바로 전에 취소가 끝나면 묶음의 나머지 정산서도 보내지 않는다 [ASVS v5.0.0-2.3.4]', async () => {
    const w = await g.world({ pg: 'TOSS', other: true });
    const beforeStart = pauseBefore(planned(g.a.store), 'startPayouts');
    const exec = g.execute(g.a, w);
    await beforeStart.reached(exec.outcome);
    expect(await g.openHold(g.b, w).outcome).toEqual({ ok: true, value: expect.objectContaining({ held: [w.statementId] }) });
    beforeStart.open();

    // 승인한 합계와 달라진 묶음이다. 남은 것만 보내면 사람이 승인하지 않은 금액이 나간다
    expect(await exec.outcome).toEqual(conflict);
    expect(g.toss.calls('POST', PAYOUTS)).toEqual([]);
    for (const id of [w.statementId, w.otherId!]) expect(await g.payoutsOf(id)).toEqual([]);
    expect(await g.statementOf(w.otherId!)).toMatchObject({ status: 'CONFIRMED', payout_batch_id: w.batchId });
  });

  test('FIX-payout-cancel-race J-T46 ④ T-04 같은 묶음의 실행 둘이 겹쳐도 지급 건은 한 벌이고 같은 멱등키로만 보낸다 [ASVS v5.0.0-2.3.4]', async () => {
    const w = await g.world({ pg: 'TOSS' });
    await g.holdBatch(w.batchId);
    const both = [g.execute(g.a, w), g.execute(g.b, w)] as const;
    await g.untilWaiting(APP_A);
    await g.untilWaiting(APP_B);
    await g.release();
    const outcomes = await Promise.all(both.map((x) => x.outcome));

    for (const o of outcomes) if (!o.ok) expect(o).toEqual(conflict);
    expect(outcomes.some((o) => o.ok)).toBe(true);
    expect(await g.payoutsOf(w.statementId)).toHaveLength(1);
    expect(new Set(g.toss.calls('POST', PAYOUTS).map((r) => r.headers['idempotency-key'])).size).toBe(1);
    expect(g.toss.payouts.size).toBe(1);
    await g.oneLiveVersion(w);
  });
});

describe('FIX-payout-cancel-race J-T46 ④ 토스의 늦은 답', () => {
  test.each(['REQUESTED', 'IN_PROGRESS'] as const)('FIX-payout-cancel-race J-T46 ④ N-01 겹친 실행이 먼저 끝나고 그 지급이 %s일 때 늦게 답을 받은 실행은 예약을 취소하지 않는다 [ASVS v5.0.0-2.3.4]', async (status) => {
    const w = await g.world({ pg: 'TOSS' });
    const answer = g.toss.gate('POST', PAYOUTS, 'after');
    const late = g.execute(g.a, w);
    await answer.reached(late.outcome);
    expect(await g.execute(g.b, w).outcome).toEqual({ ok: true, value: expect.objectContaining({ status: 'SUBMITTED' }) });
    const [sent] = [...g.toss.payouts.values()];
    if (status === 'IN_PROGRESS') {
      g.toss.setPayout(sent!.id, status);
      expect(await g.b.settlements.applyPayoutFact({ pgPayoutId: sent!.id, status, observedAt: new Date(g.clock.now()) })).toEqual({ applied: true });
    }
    answer.open();
    const out = await late.outcome;
    // 같은 키의 같은 답이라 다시 적어도 된다. 그 사이 지급이 넘어갔으면 답 쓰기는 진다
    if (!out.ok || status === 'IN_PROGRESS') expect(out).toEqual(conflict);

    expect(g.toss.calls('POST', /\/cancel$/)).toEqual([]);
    expect([...g.toss.payouts.values()].map((p) => [p.id, p.status])).toEqual([[sent!.id, status]]);
    expect(await g.payoutsOf(w.statementId)).toEqual([{ status, pg_payout_id: sent!.id, amount: PAYOUT }]);
    expect(await g.statementOf(w.statementId)).toMatchObject({ status: 'SCHEDULED', payout_batch_id: w.batchId });
  });
});

describe('FIX-payout-cancel-race J-T46 ② 답을 모르는 정산건', () => {
  test('FIX-payout-cancel-race J-T46 ② P-02 만들어졌는데 답을 잃은 정산건은 10분에서 1ms 모자라면 묻지 않고, 정각에 조회해 취소한 뒤 뺀다 [ASVS v5.0.0-2.3.4]', async () => {
    const w = await g.world({ pg: 'PORTONE' });
    const sentAt = await g.loseAnswer(w, true);
    expect(await g.openHold(g.b, w).outcome).toEqual(retrying(w));
    const before = await g.rowsOf(w);

    g.at(sentAt, UNKNOWN_FOR - 1);
    expect(await g.retry()).toEqual({ retried: 0, pending: 1 });
    expect(g.portoneCalls()).toEqual({ create: 1, lookup: 0, cancel: 0 });
    expect(await g.rowsOf(w)).toEqual(before);

    g.at(sentAt, UNKNOWN_FOR);
    expect(await g.retry()).toEqual({ retried: 1, pending: 1 });
    expect(g.portoneCalls()).toEqual({ create: 1, lookup: 1, cancel: 1 });
    expect(g.portone.transfers.get(w.statementId)?.status).toBe('CANCELLED');
    expect(await g.statementOf(w.statementId)).toEqual({ status: 'HELD', hold_reason: 'RECALCULATION', payout_batch_id: null });
    expect((await g.payoutsOf(w.statementId)).map((p) => p.status)).toEqual(['CANCELED']);
    expect(await g.complete(w)).toMatchObject({ state: 'DONE' });
    await g.oneLiveVersion(w);
  });

  const neverSent: readonly { name: string; lose: (w: World) => Promise<Date> }[] = [
    { name: '요청이 닿지 않음', lose: (w) => g.loseAnswer(w, false) },
    {
      name: '보낼 차례를 잡고 보내기 전에 죽음',
      lose: async (w) => {
        aroundNext(g.a.store, 'writePayoutChanges', async (call) => {
          await call();
          throw new Error('보내기 전에 프로세스가 죽었다(시험 주입)');
        });
        expect((await g.execute(g.a, w).outcome).ok).toBe(false);
        expect(g.portoneCalls().create).toBe(0);
        return g.sentAt(w);
      },
    },
  ];
  test.each(neverSent)('FIX-payout-cancel-race J-T46 ② P-03 $name: 10분 뒤 조회해 없으면 취소를 부르지 않고 바로 뺀다', async ({ lose }) => {
    const w = await g.world({ pg: 'PORTONE' });
    const sentAt = await lose(w);
    const { create } = g.portoneCalls();
    expect(await g.openHold(g.b, w).outcome).toEqual(retrying(w));
    g.at(sentAt, UNKNOWN_FOR);
    await g.retry();
    expect(g.portoneCalls()).toEqual({ create, lookup: 1, cancel: 0 });
    expect(await g.statementOf(w.statementId)).toMatchObject({ status: 'HELD', payout_batch_id: null });
    expect((await g.payoutsOf(w.statementId)).map((p) => p.status)).toEqual(['CANCELED']);
  });

  test.each([
    { name: '조회가 5xx', at: LOOKUP, mode: '5xx' },
    { name: '조회 응답의 모양이 틀림', at: LOOKUP, mode: 'shape' },
    { name: '취소가 5xx', at: CANCEL, mode: '5xx' },
  ] as const)('FIX-payout-cancel-race J-T46 ② P-04 $name 이면 아무것도 쓰지 않고 다음 tick에 다시 한다 [ASVS v5.0.0-16.5.3]', async ({ at, mode }) => {
    const w = await g.world({ pg: 'PORTONE' });
    const sentAt = await g.loseAnswer(w, true);
    await g.openHold(g.b, w).outcome;
    const before = await g.rowsOf(w);
    g.at(sentAt, UNKNOWN_FOR);
    g.portone.fault(at, mode, 1);
    expect(await g.retry()).toEqual({ retried: 0, pending: 1 });
    expect(await g.rowsOf(w)).toEqual(before);

    g.advance(TICK);
    expect(await g.retry()).toEqual({ retried: 1, pending: 1 });
    expect(g.portone.transfers.get(w.statementId)?.status).toBe('CANCELLED');
    expect(await g.statementOf(w.statementId)).toMatchObject({ status: 'HELD' });
  });

  test.each(['묶임', '묶이지 않음'] as const)('FIX-payout-cancel-race J-T46 ② 지급 건이 없는 CONFIRMED(%s)도 포트원에 물어, 옛 서버가 흔적 없이 남긴 정산건을 취소한 뒤에 뺀다 [ASVS v5.0.0-2.3.4]', async (bound) => {
    const w = await g.world({ pg: 'PORTONE' });
    if (bound === '묶이지 않음') expect(await g.a.store.releasePayoutBatch(w.batchId)).toBe(true);
    g.portone.transfers.set(w.statementId, { id: w.statementId, partnerId: 'peaket-old', settlementAmount: PAYOUT, settlementDate: PAYOUT_DATE, status: 'SCHEDULED' });
    g.portone.fault(LOOKUP, '5xx', 1);
    expect(await g.openHold(g.b, w).outcome).toEqual(retrying(w));
    g.advance(TICK);
    await g.retry();
    expect(g.portone.transfers.get(w.statementId)?.status).toBe('CANCELLED');
    expect(await g.statementOf(w.statementId)).toMatchObject({ status: 'HELD' });
  });
});

describe('FIX-payout-cancel-race J-T46 ② 포트원에서 이미 취소된 정산건', () => {
  test.each(['지급 건 없음', '취소된 지급 건만 남음'] as const)('FIX-payout-cancel-race J-T46 ② N-02 %s: 포트원이 취소됨이라고 답하면 취소를 부르지 않고 보류하고 새 판을 하나 만든다 [ASVS v5.0.0-2.3.4]', async (left) => {
    const w = await g.world({ pg: 'PORTONE' });
    if (left === '취소된 지급 건만 남음') await g.seedPayout({ pg: 'PORTONE', batchId: w.batchId, statementId: w.statementId, status: 'CANCELED' });
    g.portone.transfers.set(w.statementId, { id: w.statementId, partnerId: 'peaket-old', settlementAmount: PAYOUT, settlementDate: PAYOUT_DATE, status: 'CANCELLED' });
    expect(await g.openHold(g.b, w).outcome).toEqual({ ok: true, value: expect.objectContaining({ held: [w.statementId], retrying: [] }) });
    expect(g.portoneCalls()).toEqual({ create: 0, lookup: 1, cancel: 0 });
    expect(await g.statementOf(w.statementId)).toEqual({ status: 'HELD', hold_reason: 'RECALCULATION', payout_batch_id: null });
    expect(await g.complete(w)).toMatchObject({ state: 'DONE' });
    expect((await g.versions(w)).map((v) => [v.revision, v.status])).toEqual([[1, 'SUPERSEDED'], [2, 'NOTIFIED']]);
  });
});

describe('FIX-payout-cancel-race J-T46 ② 답을 모르는 토스 지급', () => {
  const HOUR = 60 * 60_000;
  const WORKER_CLAIM = 5 * 60_000;

  test('FIX-payout-cancel-race J-T46 ② T-05a 답을 잃은 토스 지급은 포트원에 묻지도 시간이 지났다고 닫지도 않고, 같은 키의 답이 온 뒤에 취소하고 새 판을 만든다 [ASVS v5.0.0-2.3.4]', async () => {
    const w = await g.world({ pg: 'TOSS' });
    const { createdAt, key } = await g.loseTossAnswer(w);
    expect(await g.openHold(g.b, w).outcome).toEqual(retrying(w));
    const before = await g.rowsOf(w);
    for (const after of [UNKNOWN_FOR, TICK]) {
      g.at(createdAt, after);
      expect(await g.retry()).toEqual({ retried: 0, pending: 1 });
    }
    expect(await g.complete(w)).toMatchObject({ state: 'PENDING', retrying: [w.statementId] });
    expect(await g.rowsOf(w)).toEqual(before);
    expect(g.portone.requests).toEqual([]);

    await g.b.settlements.submitDueBatches();
    expect(g.toss.calls('POST', PAYOUTS).map((r) => r.headers['idempotency-key'])).toEqual([key, key]);
    expect(g.toss.payouts.size).toBe(1);
    expect(await g.statementOf(w.statementId)).toMatchObject({ status: 'SCHEDULED' });

    g.advance(TICK);
    await g.retry();
    expect([...g.toss.payouts.values()].map((p) => p.status)).toEqual(['CANCELED']);
    // 보류를 쓴 바퀴와 새 판을 만드는 바퀴가 나뉘어도 된다
    g.advance(TICK);
    await g.retry();
    expect((await g.versions(w)).map((v) => [v.revision, v.status])).toEqual([[1, 'SUPERSEDED'], [2, 'NOTIFIED']]);
    expect(g.portone.requests).toEqual([]);
    await g.payLatest(w);
    await g.oneLiveVersion(w);
  });

  const silent: readonly { name: string; startAfter: number; stuck: () => Promise<void> }[] = [
    {
      name: '같은 키에 오류 응답을 받음',
      startAfter: 0,
      stuck: async () => {
        g.toss.inject({ method: 'POST', path: PAYOUTS }, { code: 'INVALID_REQUEST' });
        expect(await g.b.settlements.submitDueBatches()).toEqual({ submitted: 1, postponed: 0 });
      },
    },
    {
      // 지급일(월) 전 영업일(금) 22:00 KST가 마감이다. 21:30에 실행해 30분 뒤 마감을 넘긴다
      name: '마감을 넘겨 지급일이 미뤄짐',
      startAfter: 11.5 * HOUR,
      stuck: async () => {
        expect(await g.b.settlements.submitDueBatches()).toEqual({ submitted: 0, postponed: 1 });
      },
    },
  ];
  test.each(silent)('FIX-payout-cancel-race J-T46 ② T-05b $name: 없음으로 보지 않고, 만든 지 1시간에서 1ms 모자라면 알리지 않으며 정각부터 CS 건과 SEV3를 한 번 남긴다 [ASVS v5.0.0-16.5.3]', async ({ startAfter, stuck }) => {
    const w = await g.world({ pg: 'TOSS' });
    g.advance(startAfter);
    const { payoutId, createdAt } = await g.loseTossAnswer(w);
    expect(await g.openHold(g.b, w).outcome).toEqual(retrying(w));
    g.at(createdAt, TICK);
    await stuck();
    const kept = async () => {
      expect(await g.statementOf(w.statementId)).toMatchObject({ status: 'CONFIRMED', payout_batch_id: w.batchId });
      expect((await g.payoutsOf(w.statementId)).map((p) => [p.status, p.pg_payout_id])).toEqual([['REQUESTED', null]]);
      expect(await g.versions(w)).toHaveLength(1);
      expect(g.portone.requests).toEqual([]);
    };
    expect(await g.complete(w)).toMatchObject({ state: 'PENDING', retrying: [w.statementId] });

    g.at(createdAt, HOUR - 1);
    await g.retry();
    await kept();
    expect(await g.tracesOf(payoutId)).toEqual({ cases: [], alerts: [] });
    const eventKey = `toss-unconfirmed:${payoutId}`;
    for (const after of [HOUR, HOUR + TICK]) {
      g.at(createdAt, after);
      await g.retry();
      await kept();
      const traces = await g.tracesOf(payoutId);
      expect(traces).toEqual({ cases: [{ event_key: eventKey, kind: 'PAYOUT_DELAYED', detail: expect.stringContaining(w.statementId) }], alerts: [{ event_key: eventKey, kind: 'settlement_toss_payout_unconfirmed', severity: 'SEV3' }] });
      // 사람이 상점관리자에서 찾을 참조 번호(RB-19)
      expect(traces.cases[0]!.detail).toContain(`${w.statementId}-1`);
    }
  });

  test('FIX-payout-cancel-race J-T46 ② T-05c 지급 건을 적은 실행이 죽어도 5분에서 1ms 모자라면 보내지 않고 정각에 전송 일꾼이 잇는다 [ASVS v5.0.0-16.5.3]', async () => {
    const w = await g.world({ pg: 'TOSS' });
    const startedAt = new Date(g.clock.now());
    aroundNext(planned(g.a.store), 'startPayouts', async (call) => {
      await call();
      throw new Error('지급 건을 적은 뒤 프로세스가 죽었다(시험 주입)');
    });
    expect((await g.execute(g.a, w).outcome).ok).toBe(false);
    expect((await g.payoutsOf(w.statementId)).map((p) => [p.status, p.pg_payout_id])).toEqual([['REQUESTED', null]]);
    g.at(startedAt, WORKER_CLAIM - 1);
    await g.b.settlements.submitDueBatches();
    expect(g.toss.calls('POST', PAYOUTS)).toEqual([]);
    g.at(startedAt, WORKER_CLAIM);
    await g.b.settlements.submitDueBatches();
    expect(g.toss.calls('POST', PAYOUTS)).toHaveLength(1);
    expect(await g.statementOf(w.statementId)).toMatchObject({ status: 'SCHEDULED' });
  });
});

describe('FIX-payout-cancel-race J-T46 ③ 닫는 쪽과 다시 보내는 쪽', () => {
  /** 10분이 지나 B가 조회해 없음을 확인하고, 닫는 쓰기 바로 앞에서 멈춘 상태 */
  const aboutToClose = async (w: World) => {
    const sentAt = await g.loseAnswer(w, false);
    await g.openHold(g.b, w).outcome;
    g.at(sentAt, UNKNOWN_FOR);
    const beforeClose = pauseBefore(g.b.store, 'writePayoutChanges');
    const tick = settle(g.retry(g.b));
    await beforeClose.reached(tick.outcome);
    expect(g.portoneCalls().lookup).toBe(1);
    return { beforeClose, tick };
  };

  test('FIX-payout-cancel-race J-T46 ③ P-05 다시 보내기가 끝났으면 조회에서 없다고 본 쪽은 닫지 못하고 다시 하기에 남는다 [ASVS v5.0.0-2.3.4]', async () => {
    const w = await g.world({ pg: 'PORTONE' });
    const { beforeClose, tick } = await aboutToClose(w);
    expect(await g.execute(g.a, w).outcome).toEqual({ ok: true, value: expect.objectContaining({ status: 'SUBMITTED' }) });
    beforeClose.open();
    expect((await tick.outcome)).toMatchObject({ ok: true, value: { retried: 0 } });
    expect(await g.statementOf(w.statementId)).toEqual({ status: 'SCHEDULED', hold_reason: null, payout_batch_id: w.batchId });
    expect(await g.payoutsOf(w.statementId)).toEqual([{ status: 'REQUESTED', pg_payout_id: w.statementId, amount: PAYOUT }]);
    expect(g.liveAtPg(w)).toEqual([{ statementId: w.statementId, amount: PAYOUT }]);
  });

  test('FIX-payout-cancel-race J-T46 ③ P-05 다시 보내는 중(답이 오기 전)이어도 먼저 잡은 보내기가 이긴다 [ASVS v5.0.0-2.3.4]', async () => {
    const w = await g.world({ pg: 'PORTONE' });
    const { beforeClose, tick } = await aboutToClose(w);
    // 다시 보내기가 잡고 나가 있다. 지급 건의 상태와 빈 지급 ID는 그대로이고 잡은 시각만 다르다
    const door = g.portone.gate(CREATE, 'before');
    const exec = g.execute(g.a, w);
    await door.reached(exec.outcome);
    beforeClose.open();
    expect((await tick.outcome)).toMatchObject({ ok: true, value: { retried: 0 } });
    expect(await g.statementOf(w.statementId)).toMatchObject({ status: 'CONFIRMED', payout_batch_id: w.batchId });
    door.open();
    expect((await exec.outcome).ok).toBe(true);
    await g.oneLiveVersion(w);
  });

  test('FIX-payout-cancel-race J-T46 ③ P-06 닫기가 먼저면 묵은 지급 건을 읽은 실행은 409이고 정산건을 만들지 않는다 [ASVS v5.0.0-2.3.4]', async () => {
    const w = await g.world({ pg: 'PORTONE' });
    const sentAt = await g.loseAnswer(w, false);
    await g.openHold(g.b, w).outcome;
    g.at(sentAt, UNKNOWN_FOR);
    const beforeClaim = pauseBefore(g.a.store, 'writePayoutChanges');
    const exec = g.execute(g.a, w);
    await beforeClaim.reached(exec.outcome);
    expect(await g.retry(g.b)).toEqual({ retried: 1, pending: 1 });
    beforeClaim.open();

    expect(await exec.outcome).toEqual(conflict);
    expect(g.portoneCalls().create).toBe(1);
    expect(g.portone.transfers.size).toBe(0);
    expect(await g.statementOf(w.statementId)).toMatchObject({ status: 'HELD', payout_batch_id: null });
  });

  /** 요청이 10분 넘게 떠 있는 동안 다른 파드가 없다고 보고 닫았다. 그 뒤 정산건이 만들어진다 */
  const lateTransfer = async (w: World, beforeAnswer?: () => void) => {
    const door = g.portone.gate(CREATE, 'before');
    const exec = g.execute(g.a, w);
    await door.reached(exec.outcome);
    g.advance(UNKNOWN_FOR + 1_000);
    expect(await g.openHold(g.b, w).outcome).toEqual({ ok: true, value: expect.objectContaining({ held: [w.statementId] }) });
    expect((await g.payoutsOf(w.statementId)).map((p) => p.status)).toEqual(['CANCELED']);
    beforeAnswer?.();
    door.open();
    return exec.outcome;
  };

  test('FIX-payout-cancel-race J-T46 ③ P-07 닫은 뒤 늦게 만들어진 정산건은 만든 쪽이 취소하고 409다 [ASVS v5.0.0-2.3.4]', async () => {
    const w = await g.world({ pg: 'PORTONE' });
    expect(await lateTransfer(w)).toEqual(conflict);
    expect(g.portone.transfers.get(w.statementId)?.status).toBe('CANCELLED');
    expect(await g.statementOf(w.statementId)).toMatchObject({ status: 'HELD' });
    expect((await g.payoutsOf(w.statementId)).map((p) => p.status)).toEqual(['CANCELED']);
    await g.oneLiveVersion(w);
  });

  test('FIX-payout-cancel-race J-T46 ③ P-07 늦게 만들어진 정산건을 취소하지 못하면 CS 건과 SEV2가 하나씩 남고 되풀이해도 하나다 [ASVS v5.0.0-16.5.3]', async () => {
    const w = await g.world({ pg: 'PORTONE' });
    expect(await lateTransfer(w, () => g.portone.fault(CANCEL, '5xx', 1))).toEqual(conflict);
    expect(g.portone.transfers.get(w.statementId)?.status).toBe('SCHEDULED');
    const payoutId = (await g.q<{ id: string }>('select id from payout where statement_id = $1', [w.statementId]))[0]!.id;
    const eventKey = `payout-overlap:${payoutId}`;
    const want = { cases: [expect.objectContaining({ event_key: eventKey, kind: 'PORTONE_LEDGER_MISMATCH' })], alerts: [{ event_key: eventKey, kind: 'settlement_payout_overlap', severity: 'SEV2' }] };
    expect(await g.tracesOf(payoutId)).toEqual(want);
    await g.execute(g.a, w).outcome;
    g.advance(TICK);
    await g.tick();
    expect(await g.tracesOf(payoutId)).toEqual(want);
  });

  /** 포트원 실행 둘이 겹친 뒤: 정산건 하나가 예약된 채 살아 있고 지급 건도 한 행이다 */
  const oneTransfer = async (w: World) => {
    expect(g.portoneCalls().cancel).toBe(0);
    expect([...g.portone.transfers.values()].map((t) => [t.id, t.status])).toEqual([[w.statementId, 'SCHEDULED']]);
    expect(await g.payoutsOf(w.statementId)).toEqual([{ status: 'REQUESTED', pg_payout_id: w.statementId, amount: PAYOUT }]);
    expect(await g.statementOf(w.statementId)).toMatchObject({ status: 'SCHEDULED', payout_batch_id: w.batchId });
  };

  test('FIX-payout-cancel-race J-T46 ③ P-08 겹친 실행이 같은 정산건을 이미 적었으면 늦게 답을 받은 쪽도 성공이고 취소하지 않는다 [ASVS v5.0.0-2.3.4]', async () => {
    const w = await g.world({ pg: 'PORTONE' });
    const door = g.portone.gate(CREATE, 'after');
    const late = g.execute(g.a, w);
    await door.reached(late.outcome);
    expect(await g.execute(g.b, w).outcome).toEqual({ ok: true, value: expect.objectContaining({ status: 'SUBMITTED' }) });
    door.open();
    expect(await late.outcome).toEqual({ ok: true, value: expect.objectContaining({ status: 'SUBMITTED' }) });
    await oneTransfer(w);
  });

  test('FIX-payout-cancel-race J-T46 ③ P-08 다른 실행이 다시 잡고 확인하는 중이면 먼저 답을 받은 쪽은 409이고 취소하지 않는다 [ASVS v5.0.0-2.3.4]', async () => {
    const w = await g.world({ pg: 'PORTONE' });
    const answer = g.portone.gate(CREATE, 'after');
    const first = g.execute(g.a, w);
    await answer.reached(first.outcome);
    // 둘째는 이미 있는 정산건이라 거절(409)을 받고, 같은 것인지 조회하기 앞에 선다
    const lookup = g.portone.gate(LOOKUP, 'before');
    const second = g.execute(g.b, w);
    await lookup.reached(second.outcome);
    answer.open();
    expect(await first.outcome).toEqual(conflict);
    lookup.open();
    expect(await second.outcome).toEqual({ ok: true, value: expect.objectContaining({ status: 'SUBMITTED' }) });
    await oneTransfer(w);
  });

  /** 요청이 10분 넘게 떠 있는 동안 반려가 없다고 확인하고 지급 건과 묶음을 지웠다. 문을 열면 정산건이 만들어진다 */
  const lateAfterRelease = async (w: World) => {
    const door = g.portone.gate(CREATE, 'before');
    const exec = g.execute(g.a, w);
    await door.reached(exec.outcome);
    const payoutId = (await g.q<{ id: string }>('select id from payout where statement_id = $1', [w.statementId]))[0]?.id;
    g.advance(UNKNOWN_FOR + 1_000);
    expect(await g.b.settlements.releasePayoutBatch(w.batchId)).toEqual({ released: true });
    expect(await g.payoutsOf(w.statementId)).toEqual([]);
    return { door, exec, payoutId };
  };
  const freed = { status: 'CONFIRMED', hold_reason: null, payout_batch_id: null };

  test.each(['취소 성공', '취소 실패'] as const)('FIX-payout-cancel-race J-T46 ③ P-09 반려가 지급 건을 지운 뒤 늦게 만들어진 정산건도 만든 쪽이 취소하고 409다(%s) [ASVS v5.0.0-2.3.4]', async (cancel) => {
    const w = await g.world({ pg: 'PORTONE' });
    const { door, exec, payoutId } = await lateAfterRelease(w);
    const failed = cancel === '취소 실패';
    if (failed) g.portone.fault(CANCEL, '5xx', 1);
    door.open();
    expect(await exec.outcome).toEqual(conflict);
    expect(g.portoneCalls().cancel).toBe(1);
    expect(g.portone.transfers.get(w.statementId)?.status).toBe(failed ? 'SCHEDULED' : 'CANCELLED');
    expect(await g.statementOf(w.statementId)).toEqual(freed);
    const eventKey = `payout-overlap:${payoutId}`;
    expect(await g.tracesOf(payoutId!)).toEqual(
      failed
        ? { cases: [expect.objectContaining({ event_key: eventKey, kind: 'PORTONE_LEDGER_MISMATCH' })], alerts: [{ event_key: eventKey, kind: 'settlement_payout_overlap', severity: 'SEV2' }] }
        : { cases: [], alerts: [] },
    );
  });

  test('FIX-payout-cancel-race J-T46 ③ P-10 반려 뒤 새 묶음이 같은 정산서를 이미 보냈으면 늦은 쪽은 409이고 새 지급의 정산건을 취소하지 않는다 [ASVS v5.0.0-2.3.4]', async () => {
    const w = await g.world({ pg: 'PORTONE' });
    const { door, exec } = await lateAfterRelease(w);
    const batchId = await g.payNewBatch('PORTONE', PAYOUT_DATE, g.b);
    door.open();
    expect(await exec.outcome).toEqual(conflict);
    await oneTransfer({ ...w, batchId });
  });

  test('FIX-payout-cancel-race J-T46 ③ N-03 지급 건이 취소된 채 남아 있어도 새 묶음이 쓰는 정산건이면 늦은 쪽은 409이고 취소하지 않는다 [ASVS v5.0.0-2.3.4]', async () => {
    const w = await g.world({ pg: 'PORTONE' });
    const door = g.portone.gate(CREATE, 'before');
    const exec = g.execute(g.a, w);
    await door.reached(exec.outcome);
    // 닫힌 행을 남긴 채 같은 정산서가 새 묶음으로 지급됐다. 지급 건의 참조 번호가 유일해 서비스로는 만들 수 없어 바로 심는다
    g.advance(UNKNOWN_FOR + 1_000);
    const next = await g.world({ pg: 'PORTONE', payoutDate: '2026-12-01' });
    await g.q("update payout set status = 'CANCELED' where statement_id = $1", [w.statementId]);
    await g.q("update settlement_statement set status = 'SCHEDULED', payout_batch_id = $2 where id = $1", [w.statementId, next.batchId]);
    await g.seedPayout({ pg: 'PORTONE', batchId: next.batchId, statementId: w.statementId, status: 'REQUESTED', seq: 2 });
    door.open();
    expect(await exec.outcome).toEqual(conflict);
    expect(g.portoneCalls().cancel).toBe(0);
    expect(g.portone.transfers.get(w.statementId)?.status).toBe('SCHEDULED');
    expect((await g.payoutsOf(w.statementId)).map((p) => p.status).sort()).toEqual(['CANCELED', 'REQUESTED']);
  });
});

describe('FIX-payout-cancel-race J-T46 ④ 묶음을 바꾸는 쓰기들의 잠금 차례', () => {
  const others: readonly { name: string; status: 'APPROVED' | 'PENDING_APPROVAL'; run: (w: World) => Promise<unknown> }[] = [
    { name: '반려', status: 'APPROVED', run: (w) => g.a.settlements.releasePayoutBatch(w.batchId) },
    { name: '만료', status: 'PENDING_APPROVAL', run: (w) => g.a.settlements.expireBatch(w.batchId, { approvalId: `system:${w.batchId}`, postponedPayoutDate: '2026-12-01' }) },
    {
      name: '승인',
      status: 'PENDING_APPROVAL',
      run: (w) => g.a.settlements.approveBatch(w.batchId, g.approvals.approve({ batchId: w.batchId, pg: 'TOSS', pgStore: 'STANDARD', payoutDate: PAYOUT_DATE, totalAmount: PAYOUT, statementCount: 1 }, new Date(g.clock.now()))),
    },
  ];
  test.each(others.flatMap((o) => [true, false].map((unbatchFirst) => ({ ...o, unbatchFirst, order: unbatchFirst ? '빼기 먼저' : '빼기 나중' }))))(
    'FIX-payout-cancel-race J-T46 ④ T-05 묶음 빼기와 $name ($order) 겹쳐도 교착 없이 끝나고 묶음 합계가 묶인 정산서와 맞는다 [ASVS v5.0.0-2.3.4]',
    async ({ name, status, run, unbatchFirst }) => {
      const w = await g.world({ pg: 'TOSS', status });
      // 승인은 정산서를 잡지 않으므로 묶음 행에 줄을 세우고, 나머지는 묶음을 잡은 채 정산서에서 멈추게 한다
      if (name === '승인') await g.holdBatch(w.batchId);
      else await g.holdStatement(w.statementId);
      const unbatch = () => g.b.settlements.openEventRecalculation({ requestId: w.requestId, eventId: w.eventId, kind: 'CANCEL', confirmedAt: new Date(g.clock.now()) });
      const race = { gatekeeper: g.gatekeeper, watcher: g.watcher };
      const outcomes: readonly Outcome<unknown>[] = unbatchFirst
        ? await raceBehind({ ...race, appA: APP_B, appB: APP_A }, unbatch, () => run(w))
        : await raceBehind({ ...race, appA: APP_A, appB: APP_B }, () => run(w), unbatch);

      // 진 쪽은 409(이름은 짝마다 다르다)나 다시 하기다. 500이나 교착은 없다
      for (const o of outcomes) if (!o.ok) expect(o).toEqual({ ok: false, error: expect.objectContaining({ status: 409 }) });
      const bound = (await g.q<{ total: number; n: number }>('select coalesce(sum(payout_amount), 0)::int as total, count(*)::int as n from settlement_statement where payout_batch_id = $1', [w.batchId]))[0];
      const batch = (await g.q<{ status: string; total: number; n: number }>('select status, total_amount::int as total, statement_count as n from payout_batch where id = $1', [w.batchId]))[0];
      // 풀리거나 만료한 묶음에는 정산서가 남지 않는다(만료한 묶음의 합계는 만료할 때의 값이다)
      expect(bound).toEqual(batch && batch.status !== 'EXPIRED' ? { total: batch.total, n: batch.n } : { total: 0, n: 0 });
      // 진 보류는 다음 tick에 된다
      g.advance(TICK);
      await g.retry();
      expect(await g.statementOf(w.statementId)).toMatchObject({ status: 'HELD', payout_batch_id: null });
    },
  );

  test('FIX-payout-cancel-race J-T46 ④ T-06 토스 답 쓰기가 정산서를 기다리는 동안 빼려는 다시 계산은 기다리지 않고 다시 하기로 끝나고, 답 쓰기는 교착 없이 성공한다 [ASVS v5.0.0-2.3.4]', async () => {
    const w = await g.world({ pg: 'TOSS' });
    // 다시 계산은 지급 건이 없던 때를 읽었다. 그래서 막는 것은 빼는 쓰기뿐이다
    const beforeWrite = pauseBefore(g.b.store, 'writePayoutChanges');
    const hold = g.openHold(g.b, w);
    await beforeWrite.reached(hold.outcome);
    const answer = g.toss.gate('POST', PAYOUTS, 'after');
    const exec = g.execute(g.a, w);
    await answer.reached(exec.outcome);
    await g.holdStatement(w.statementId);
    answer.open();
    await g.untilWaiting(APP_A);
    beforeWrite.open();
    const unbatch = await g.untilWaiting(APP_B, hold.ended);
    await g.release();

    const outcomes = [await exec.outcome, await hold.outcome] as const;
    expectNoDeadlock(outcomes);
    expect(outcomes).toEqual([{ ok: true, value: expect.objectContaining({ status: 'SUBMITTED' }) }, retrying(w)]);
    expect(unbatch, '다시 계산이 정산서를 기다렸다').toBe('ended');
    expect(await g.statementOf(w.statementId)).toMatchObject({ status: 'SCHEDULED', payout_batch_id: w.batchId });
  });
});

describe('FIX-payout-cancel-race J-T46 ⑤ 살아 있는 지급 건과 새 판', () => {
  test.each([
    { live: 'REQUESTED', closed: 'CANCELED' },
    { live: 'IN_PROGRESS', closed: 'FAILED' },
    { live: 'COMPLETED', closed: 'FAILED' },
  ] as const)('FIX-payout-cancel-race J-T46 ⑤ S-01 $live 지급 건이 있는 보류 정산서는 완료해도 새 판이 되지 않고 다시 하기에 남으며, $closed 되면 새 판 하나다 [ASVS v5.0.0-2.3.4]', async ({ live, closed }) => {
    const w = await g.world({ pg: 'TOSS' });
    await g.openHold(g.b, w).outcome;
    expect(await g.statementOf(w.statementId)).toMatchObject({ status: 'HELD' });
    const { payoutId } = await g.seedPayout({ pg: 'TOSS', batchId: w.batchId, statementId: w.statementId, status: live });

    expect(await g.complete(w)).toMatchObject({ state: 'PENDING', retrying: [w.statementId], recalculated: [] });
    expect((await g.versions(w)).map((v) => [v.revision, v.status])).toEqual([[1, 'HELD']]);
    g.advance(TICK);
    expect(await g.retry()).toEqual({ retried: 0, pending: 1 });
    expect(await g.versions(w)).toHaveLength(1);

    await g.q('update payout set status = $2 where id = $1', [payoutId, closed]);
    g.advance(TICK);
    expect(await g.retry()).toEqual({ retried: 1, pending: 0 });
    expect((await g.versions(w)).map((v) => [v.revision, v.status])).toEqual([[1, 'SUPERSEDED'], [2, 'NOTIFIED']]);
    await g.retry();
    expect(await g.versions(w)).toHaveLength(2);
  });

  test('FIX-payout-cancel-race J-T46 ⑤ S-02 실패한 지급 건을 다시 보내는 쓰기가 정산서를 잡고 있으면, 지급 건이 없다고 읽은 보류는 진다 [ASVS v5.0.0-2.3.4]', async () => {
    const w = await g.world({ pg: 'TOSS' });
    const payoutId = await g.seedFailed(w);
    await g.holdStatement(w.statementId);
    const [resend, hold] = await raceBehind(
      { gatekeeper: g.gatekeeper, watcher: g.watcher, appA: APP_A, appB: APP_B },
      () => g.a.settlements.retryPayout(payoutId, { actorId: 'operator-1' }),
      () => g.b.settlements.openEventRecalculation({ requestId: w.requestId, eventId: w.eventId, kind: 'CANCEL', confirmedAt: new Date(g.clock.now()) }),
    );
    expect(resend).toEqual({ ok: true, value: expect.objectContaining({ status: 'REQUESTED', retryOfPayoutId: payoutId }) });
    expect(hold).toEqual(retrying(w));
    expect(await g.statementOf(w.statementId)).toMatchObject({ status: 'SCHEDULED', payout_batch_id: w.batchId });
  });

  test('FIX-payout-cancel-race J-T46 ⑤ N-04 포트원의 실패한 지급 건을 다시 보내면 행만 생기고, 전송 일꾼도 다시 실행도 포트원에 정산건을 만들지 않는다 [ASVS v5.0.0-2.3.4]', async () => {
    const w = await g.world({ pg: 'PORTONE' });
    const payoutId = await g.seedFailed(w);
    const resent = await g.a.settlements.retryPayout(payoutId, { actorId: 'operator-1' });
    expect(resent).toMatchObject({ status: 'REQUESTED', pgPayoutId: null, retryOfPayoutId: payoutId });
    g.advance(TICK);
    await g.b.settlements.submitDueBatches();
    await g.execute(g.a, w).outcome;
    expect(g.portoneCalls().create).toBe(0);
    expect((await g.payoutsOf(w.statementId)).map((p) => [p.status, p.pg_payout_id])).toEqual([['FAILED', w.statementId], ['REQUESTED', null]]);
  });

  test('FIX-payout-cancel-race J-T46 ⑤ S-03 보류가 먼저 끝난 정산서의 실패한 지급 건은 기다리던 재요청도, 새 판이 생긴 뒤의 재요청도 다시 보내지 못한다 [ASVS v5.0.0-2.3.4]', async () => {
    const w = await g.world({ pg: 'TOSS' });
    const payoutId = await g.seedFailed(w);
    const notRetryable = { ok: false, error: expect.objectContaining({ status: 409, slug: 'payout-not-retryable' }) };
    const untouched = async () => {
      expect((await g.payoutsOf(w.statementId)).map((p) => p.status)).toEqual(['FAILED']);
      expect(await g.retryAuditsOf(payoutId)).toBe(0);
      expect(await g.nextSubmitAt(w)).toBeNull();
    };

    const [hold, resend] = await g.holdThenRetry(w, payoutId);
    expect(hold).toEqual({ ok: true, value: expect.objectContaining({ held: [w.statementId] }) });
    expect(resend).toEqual(notRetryable);
    expect(await g.statementOf(w.statementId)).toMatchObject({ status: 'HELD' });
    await untouched();

    expect(await g.complete(w)).toMatchObject({ state: 'DONE' });
    expect((await g.versions(w)).map((v) => [v.revision, v.status])).toEqual([[1, 'SUPERSEDED'], [2, 'NOTIFIED']]);
    expect(await settle(g.a.settlements.retryPayout(payoutId, { actorId: 'operator-1' })).outcome).toEqual(notRetryable);
    await untouched();
    await g.a.settlements.submitDueBatches();
    expect(g.toss.calls('POST', PAYOUTS)).toEqual([]);
    await g.oneLiveVersion(w);
  });

  test.each(['HELD', 'SUPERSEDED', 'SCHEDULED', '다른 묶음의 SCHEDULED'] as const)('FIX-payout-cancel-race J-T46 ⑤ S-04 %s 정산서의 지급이 일시 오류로 실패했다는 결과를 반영하고, 같은 묶음의 SCHEDULED일 때만 새 순번을 만든다 [ASVS v5.0.0-2.3.4]', async (status) => {
    const w = await g.world({ pg: 'TOSS' });
    const { payoutId, pgPayoutId } = await g.seedPayout({ pg: 'TOSS', batchId: w.batchId, statementId: w.statementId, status: 'REQUESTED' });
    await g.q("update payout_batch set status = 'SUBMITTED' where id = $1", [w.batchId]);
    const retryable = status === 'SCHEDULED';
    // 실행한 뒤의 보류와 새 판은 묶음을 떼지 않는다. 막는 것은 상태뿐이다
    const elsewhere = status === '다른 묶음의 SCHEDULED' ? await g.world({ pg: 'TOSS', payoutDate: '2026-12-01' }) : undefined;
    await g.q('update settlement_statement set status = $2, payout_batch_id = $3 where id = $1', [w.statementId, elsewhere ? 'SCHEDULED' : status, (elsewhere ?? w).batchId]);

    expect(await settle(g.a.settlements.applyPayoutFact({ pgPayoutId: pgPayoutId!, status: 'FAILED', errorCode: 'TEMPORARY_ERROR', observedAt: new Date(g.clock.now()) })).outcome).toEqual({ ok: true, value: { applied: true } });
    expect((await g.payoutsOf(w.statementId)).map((p) => p.status)).toEqual(retryable ? ['FAILED', 'REQUESTED'] : ['FAILED']);
    expect(await g.retryAuditsOf(payoutId)).toBe(retryable ? 1 : 0);
    expect(await g.nextSubmitAt(w)).toEqual(retryable ? new Date(g.clock.now()) : null);
    expect((await g.tracesOf(payoutId)).cases).toEqual([]);
    // 다른 묶음에 묶인 정산서의 상태를 실패로 옮길지는 계획이 정하지 않았다
    if (!elsewhere) expect(await g.statementOf(w.statementId)).toMatchObject({ status: retryable ? 'FAILED' : status });
  });

  const pulls: readonly { name: string; pull: (w: World) => Promise<unknown> }[] = [
    { name: '회차 취소', pull: (w) => g.openHold(g.b, w).outcome },
    {
      name: '계좌 변경 보류',
      pull: async (w) => {
        await g.q("update payout_account set hold_until = '2026-12-04T00:00:00Z' where promoter_id = $1", [w.promoterId]);
        return settle(g.b.settlements.retryAccountChangeCancellations()).outcome;
      },
    },
  ];
  test.each(pulls.map((p) => [p.name, p.pull] as const))('FIX-payout-cancel-race J-T46 ⑤ H-01 %s: 예약을 취소하는 사이 실패한 조각이 다시 보내지면 보류하지 않고 취소한 조각만 적으며, 다음 바퀴가 그 예약을 또 취소하지 않는다 [ASVS v5.0.0-2.3.4]', async (name, pull) => {
    const w = await g.world({ pg: 'TOSS' });
    await g.q("update settlement_statement set status = 'SCHEDULED' where id = $1", [w.statementId]);
    await g.q("update payout_batch set status = 'PARTIAL_FAILED' where id = $1", [w.batchId]);
    const half = { pg: 'TOSS' as const, batchId: w.batchId, statementId: w.statementId, amount: PAYOUT / 2 };
    const failed = await g.seedPayout({ ...half, status: 'FAILED', seq: 1 });
    const accepted = await g.seedPayout({ ...half, status: 'REQUESTED', seq: 2 });
    const cancelPath = new RegExp(`^/v2/payouts/${accepted.pgPayoutId}/cancel$`);
    // 사람의 재요청은 계좌 보류가 걸리기 전에 확인을 마치고 쓰기 앞에 서 있다
    const beforeResend = pauseBefore(g.a.store, 'writePayoutChanges');
    const resend = settle(g.a.settlements.retryPayout(failed.payoutId, { actorId: 'operator-1' }));
    await beforeResend.reached(resend.outcome);
    const answer = g.toss.gate('POST', cancelPath, 'after');
    const first = settle(pull(w));
    await answer.reached(first.outcome);
    beforeResend.open();
    expect((await resend.outcome).ok).toBe(true);
    answer.open();
    expect((await first.outcome).ok).toBe(true);

    const settled = async () => {
      expect(await g.statementOf(w.statementId)).toEqual({ status: 'SCHEDULED', hold_reason: null, payout_batch_id: w.batchId });
      expect((await g.payoutsOf(w.statementId)).map((p) => p.status)).toEqual(['FAILED', 'CANCELED', 'REQUESTED']);
      expect(g.toss.calls('POST', cancelPath)).toHaveLength(1);
    };
    await settled();
    g.advance(TICK);
    if (name === '회차 취소') expect(await g.retry()).toEqual({ retried: 0, pending: 1 });
    else await g.b.settlements.retryAccountChangeCancellations();
    await settled();
  });
});

describe('FIX-payout-cancel-race J-T46 ⑥ 반려와 답을 모르는 정산건', () => {
  const notReleasable = { ok: false, error: expect.objectContaining({ status: 409, slug: 'payout-batch-not-releasable' }) };
  const releaseBatch = (w: World) => settle(g.b.settlements.releasePayoutBatch(w.batchId)).outcome;

  test.each([
    { name: '포트원에 없음', arrived: false, calls: { create: 1, lookup: 1, cancel: 0 } },
    { name: '포트원에 있음', arrived: true, calls: { create: 1, lookup: 1, cancel: 1 } },
  ])('FIX-payout-cancel-race J-T46 ⑥ R-01 $name: 10분 전에는 409이고, 10분에 조회해 닫은 뒤에만 묶음을 푼다 [ASVS v5.0.0-2.3.4]', async ({ arrived, calls }) => {
    const w = await g.world({ pg: 'PORTONE' });
    const sentAt = await g.loseAnswer(w, arrived);
    const before = await g.rowsOf(w);
    g.at(sentAt, UNKNOWN_FOR - 1);
    expect(await releaseBatch(w)).toEqual(notReleasable);
    expect(g.portoneCalls()).toEqual({ create: 1, lookup: 0, cancel: 0 });
    expect(await g.rowsOf(w)).toEqual(before);

    g.at(sentAt, UNKNOWN_FOR);
    expect(await releaseBatch(w)).toEqual({ ok: true, value: { released: true } });
    expect(g.portoneCalls()).toEqual(calls);
    expect(g.liveAtPg(w)).toEqual([]);
    expect(await g.q('select id from payout_batch where id = $1', [w.batchId])).toEqual([]);
    expect(await g.payoutsOf(w.statementId)).toEqual([]);
    expect(await g.statementOf(w.statementId)).toEqual({ status: 'CONFIRMED', hold_reason: null, payout_batch_id: null });
  });

  test('FIX-payout-cancel-race J-T46 ⑥ R-01 조회가 실패하면 409이고 아무것도 지우지 않는다 [ASVS v5.0.0-16.5.3]', async () => {
    const w = await g.world({ pg: 'PORTONE' });
    const sentAt = await g.loseAnswer(w, true);
    const before = await g.rowsOf(w);
    g.at(sentAt, UNKNOWN_FOR);
    g.portone.fault(LOOKUP, '5xx', 1);
    expect(await releaseBatch(w)).toEqual(notReleasable);
    expect(await g.rowsOf(w)).toEqual(before);
    expect(g.liveAtPg(w)).toHaveLength(1);
  });

  test('FIX-payout-cancel-race J-T46 ⑥ R-01 지급 ID가 적힌 지급 건이 하나라도 섞이면 묻지 않고 409다', async () => {
    const w = await g.world({ pg: 'PORTONE', other: true });
    // 첫 정산서는 등록되고 둘째 정산서의 답만 잃는다
    let sent = 0;
    g.portone.onRequest = (r) => {
      if (r.template === CREATE && (sent += 1) === 2) g.portone.fault(CREATE, 'reset', 1);
    };
    expect((await g.execute(g.a, w).outcome).ok).toBe(false);
    const payouts = await g.q<{ pg_payout_id: string | null }>('select pg_payout_id from payout where batch_id = $1 order by pg_payout_id nulls last', [w.batchId]);
    expect(payouts.map((p) => p.pg_payout_id !== null)).toEqual([true, false]);
    const before = await g.rowsOf(w);
    g.advance(TICK);
    expect(await releaseBatch(w)).toEqual(notReleasable);
    expect(g.portoneCalls()).toEqual({ create: 2, lookup: 0, cancel: 0 });
    expect(await g.rowsOf(w)).toEqual(before);
  });

  test('FIX-payout-cancel-race J-T46 ⑥ R-03 답을 모르는 토스 묶음은 10분이 지나도 반려하지 않고 포트원에 묻지 않는다 [ASVS v5.0.0-2.3.4]', async () => {
    const w = await g.world({ pg: 'TOSS' });
    const { createdAt } = await g.loseTossAnswer(w);
    const before = await g.rowsOf(w);
    g.at(createdAt, UNKNOWN_FOR);
    expect(await releaseBatch(w)).toEqual(notReleasable);
    expect(await g.rowsOf(w)).toEqual(before);
    expect(g.portone.requests).toEqual([]);
  });

  test('FIX-payout-cancel-race J-T46 ⑥ R-02 반려가 조회로 없다고 본 사이 다시 실행이 보낼 차례를 잡으면 반려는 409이고 지급 건이 남는다 [ASVS v5.0.0-2.3.4]', async () => {
    const w = await g.world({ pg: 'PORTONE' });
    const sentAt = await g.loseAnswer(w, false);
    g.at(sentAt, UNKNOWN_FOR);
    const beforeRelease = pauseBefore(g.b.store, 'releasePayoutBatch');
    const release = releaseBatch(w);
    await beforeRelease.reached(release);
    expect(g.portoneCalls().lookup).toBe(1);
    // 다시 실행은 나가 있다: 묶음은 아직 APPROVED이고 지급 건은 보낸 시각만 바뀌었다
    const door = g.portone.gate(CREATE, 'before');
    const exec = g.execute(g.a, w);
    await door.reached(exec.outcome);
    beforeRelease.open();
    expect(await release).toEqual(notReleasable);
    door.open();
    expect(await exec.outcome).toEqual({ ok: true, value: expect.objectContaining({ status: 'SUBMITTED' }) });
    expect(await g.payoutsOf(w.statementId)).toEqual([{ status: 'REQUESTED', pg_payout_id: w.statementId, amount: PAYOUT }]);
    expect(await g.statementOf(w.statementId)).toMatchObject({ status: 'SCHEDULED', payout_batch_id: w.batchId });
  });
});

describe('FIX-payout-cancel-race J-T46 ⑦ 이미 겹친 지급 건', () => {
  const overlapKey = (payoutId: string) => `payout-overlap:${payoutId}`;
  const HOWS = ['HELD', 'SUPERSEDED', 'CARRIED_OVER', '다른 묶음'] as const;
  /** 겹친 모습 하나: 보류·옛 판·이월로 빠졌거나 다른 묶음에 묶인 정산서에 살아 있는 지급 건이 남았다 */
  const misplace = async (w: World, how: (typeof HOWS)[number]) => {
    if (how !== '다른 묶음') {
      await g.q('update settlement_statement set status = $2, payout_batch_id = null where id = $1', [w.statementId, how]);
      return;
    }
    const elsewhere = await g.world({ pg: w.pg, payoutDate: '2026-12-01' });
    await g.q("update settlement_statement set status = 'SCHEDULED', payout_batch_id = $2 where id = $1", [w.statementId, elsewhere.batchId]);
  };

  test.each((['TOSS', 'PORTONE'] as const).flatMap((pg) => HOWS.flatMap((how) => (['REQUESTED', 'IN_PROGRESS', 'COMPLETED'] as const).map((status) => ({ pg, how, status })))))(
    'FIX-payout-cancel-race J-T46 ⑦ O-01 $pg $how $status: 정산 일꾼이 예약된 것만 취소하고 건과 SEV2를 한 번 남긴다 [ASVS v5.0.0-2.3.4]',
    async ({ pg, how, status }) => {
      const w = await g.world({ pg });
      const { payoutId, pgPayoutId } = await g.seedPayout({ pg, batchId: w.batchId, statementId: w.statementId, status });
      await misplace(w, how);
      const cancelled = status === 'REQUESTED';
      for (let i = 0; i < 2; i += 1) {
        await g.tick();
        g.advance(TICK);
        expect(await g.tracesOf(payoutId)).toEqual({
          cases: expect.arrayContaining([{ event_key: overlapKey(payoutId), kind: pg === 'TOSS' ? 'PAYOUT_ERROR' : 'PORTONE_LEDGER_MISMATCH', detail: expect.stringContaining(w.statementId) }]),
          alerts: expect.arrayContaining([{ event_key: overlapKey(payoutId), kind: 'settlement_payout_overlap', severity: 'SEV2' }]),
        });
      }
      const detail = (await g.tracesOf(payoutId)).cases.find((c) => c.event_key === overlapKey(payoutId))!.detail!;
      expect(detail).toContain(status);
      expect(detail).toContain(cancelled ? '취소함' : '취소하지 못함');
      expect((await g.payoutsOf(w.statementId)).map((p) => p.status)).toEqual([cancelled ? 'CANCELED' : status]);
      const cancels = pg === 'TOSS' ? g.toss.calls('POST', new RegExp(`^/v2/payouts/${pgPayoutId}/cancel$`)).length : g.portoneCalls().cancel;
      expect(cancels).toBe(cancelled ? 1 : 0);
    },
  );

  test.each(['TOSS', 'PORTONE'] as const)('FIX-payout-cancel-race J-T46 ⑦ O-01 %s 취소가 실패해도 건과 SEV2를 남기고 지급 건은 그대로 둔다 [ASVS v5.0.0-16.5.3]', async (pg) => {
    const w = await g.world({ pg });
    const { payoutId, pgPayoutId } = await g.seedPayout({ pg, batchId: w.batchId, statementId: w.statementId, status: 'REQUESTED' });
    await misplace(w, 'SUPERSEDED');
    if (pg === 'TOSS') g.toss.inject({ method: 'POST', path: new RegExp(`^/v2/payouts/${pgPayoutId}/cancel$`) }, 'SERVER_ERROR');
    else g.portone.fault(CANCEL, '5xx', 1);
    await g.tick();
    const traces = await g.tracesOf(payoutId);
    expect(traces.cases.map((c) => c.detail)).toEqual([expect.stringContaining('취소하지 못함')]);
    expect(traces.alerts).toHaveLength(1);
    expect((await g.payoutsOf(w.statementId)).map((p) => p.status)).toEqual(['REQUESTED']);
  });

  test('FIX-payout-cancel-race J-T46 ⑦ O-01 정상 자료(예약됨·지급됨·일부 실패·다시 보낸 건·취소된 건)에는 건도 경보도 취소도 없다', async () => {
    const w = await g.world({ pg: 'TOSS', other: true });
    await g.q("update settlement_statement set status = 'SCHEDULED' where id = $1", [w.statementId]);
    await g.q("update settlement_statement set status = 'PAID' where id = $1", [w.otherId]);
    await g.q("update payout_batch set status = 'SUBMITTED' where id = $1", [w.batchId]);
    const half = { pg: 'TOSS' as const, batchId: w.batchId, statementId: w.statementId, amount: PAYOUT / 2 };
    const failed = await g.seedPayout({ ...half, status: 'FAILED', seq: 1 });
    await g.seedPayout({ ...half, status: 'REQUESTED', seq: 2 });
    await g.seedPayout({ ...half, status: 'REQUESTED', seq: 3, retryOfPayoutId: failed.payoutId });
    await g.seedPayout({ pg: 'TOSS', batchId: w.batchId, statementId: w.otherId!, status: 'COMPLETED' });
    // 정상으로 보류된 정산서: 지급 건은 취소됐다
    const held = await g.world({ pg: 'PORTONE' });
    await g.seedPayout({ pg: 'PORTONE', batchId: held.batchId, statementId: held.statementId, status: 'CANCELED' });
    await misplace(held, 'HELD');
    await g.tick();
    expect(await g.q("select event_key from settlement_case_request where event_key like 'payout-overlap:%'")).toEqual([]);
    expect(await g.q("select event_key from settlement_alert_request where kind = 'settlement_payout_overlap'")).toEqual([]);
    expect(g.toss.calls('POST', /\/cancel$/)).toEqual([]);
    expect(g.portoneCalls().cancel).toBe(0);
  });

  test.each(['TOSS', 'PORTONE'] as const)('FIX-payout-cancel-race J-T46 ⑦ O-02 %s 옛 서버가 잠그지 않고 넣은 지급 건이 있으면 새 판을 만들지 않고 대조가 알린다 [ASVS v5.0.0-2.3.4]', async (pg) => {
    const w = await g.world({ pg });
    expect(await g.openHold(g.b, w).outcome).toEqual({ ok: true, value: expect.objectContaining({ held: [w.statementId] }) });
    // 옛 서버의 INSERT는 정산서가 빠졌는지 보지 않는다
    const { payoutId } = await g.seedPayout({ pg, batchId: w.batchId, statementId: w.statementId, status: 'REQUESTED', pgPayoutId: null });
    expect(await g.complete(w)).toMatchObject({ state: 'PENDING', retrying: [w.statementId] });
    expect(await g.versions(w)).toHaveLength(1);
    await g.tick();
    expect((await g.tracesOf(payoutId)).alerts).toEqual([{ event_key: overlapKey(payoutId), kind: 'settlement_payout_overlap', severity: 'SEV2' }]);
  });
});

describe('FIX-payout-cancel-race J-T46 지급 건을 적고 닫는 저장소 계약(실제 PostgreSQL)', () => {
  test.each(intentCases.map((c) => [c.name, c.run] as const))('FIX-payout-cancel-race J-T46 실제 PostgreSQL: %s', async (_name, run) => {
    await run(g.a.store, (payoutId) => g.retryAuditsOf(payoutId));
  });
});
