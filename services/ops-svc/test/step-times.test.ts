// 사건의 단계 시각표와 계정 하나 펼치기(docs/features/forensic-replay.md §2.3·§4.1, FX-T25, ADR-0702).
// 단계 기록은 조사 갈래 시험 시드에서 가져와 답을 시드의 값과 견준다.
import { randomUUID } from 'node:crypto';
import { PROBLEM_TYPE_BASE } from '@peaket/platform';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { SALE_START_ISO } from '../../../tools/local/inv-seed/scenario.mjs';
import { buildInvSeed } from '../../../tools/local/inv-seed/seed-inv.mjs';
import { stepTimesOf, togetherCounts, type JourneyEvent, type JourneyStep, type StepBaseline } from '../src/modules/investigations/domain/step-times.js';
import { DAY, NOW, SALE_ENDS, SALE_START, frozenEvent, seedCase, startPostSale } from './post-sale-support.js';

const event = (accountId: string, journeyId: string, step: JourneyStep, atMs: number, result: string | null = null): JourneyEvent => ({ accountId, journeyId, step, atMs: SALE_START + atMs, result });
const rowsOf = (accountIds: readonly string[], events: readonly JourneyEvent[], baselines: readonly StepBaseline[] = []) => stepTimesOf({ accountIds, events, baselines, saleStartMs: SALE_START });
const baseline = (step: JourneyStep, p1Ms: number | null): StepBaseline => ({ step, journeyCount: p1Ms === null ? 20 : 400, p1Ms, p50Ms: p1Ms, p99Ms: p1Ms });

describe('단계 시각표의 계산', () => {
  test('FX-T25 ①③ 심어 둔 여섯 계정의 시각이 시드와 같고, 200ms 안의 다섯에만 <같은 때 5>가 붙는다', () => {
    const seed = buildInvSeed({ eventId: randomUUID(), performanceDate: '2027-01-01' });
    const { accountIds, lateAccountId } = seed.bundles.together as { accountIds: string[]; lateAccountId: string };
    const accounts = [...accountIds, lateAccountId];
    const accountOf = new Map<string, string>(seed.links.filter((l: any) => accounts.includes(l.account_id)).map((l: any) => [l.journey_id, l.account_id]));
    const steps = seed.steps.filter((s: any) => accountOf.has(s.journey_id));
    const saleStartMs = Date.parse(SALE_START_ISO);
    const events = steps.map((s: any): JourneyEvent => ({ accountId: accountOf.get(s.journey_id)!, journeyId: s.journey_id, step: s.step, atMs: Date.parse(s.ts), result: null }));
    const rows = stepTimesOf({ accountIds: accounts, events, baselines: [], saleStartMs });
    expect(rows.map((r) => r.accountId)).toEqual(accounts);
    for (const row of rows) {
      const wanted = events.filter((e: JourneyEvent) => e.accountId === row.accountId).map((e: JourneyEvent) => [e.step, e.atMs - saleStartMs]);
      expect(Object.fromEntries(row.steps.map((s) => [s.step, s.atMs]))).toEqual(Object.fromEntries(wanted));
      expect(new Set(row.steps.map((s) => s.togetherCount))).toEqual(new Set([row.accountId === lateAccountId ? 0 : 5]));
    }
  });

  test('FX-T25 ③ 창은 자리마다 옮겨 가장 많이 겹친 수를 쓰고, 경계 200ms는 함께로 201ms는 따로로 본다', () => {
    expect(togetherCounts([0, 200])).toEqual([2, 2]);
    expect(togetherCounts([0, 201])).toEqual([0, 0]);
    expect(togetherCounts([400, 0, 150, 300])).toEqual([2, 2, 2, 2]);
    expect(togetherCounts([300, 0, 150, 200])).toEqual([3, 3, 3, 3]);
    expect(togetherCounts([])).toEqual([]);
  });

  test('FX-T25 ①④ 앞 단계가 없으면 걸린 시간이 비고, 1 백분위보다 짧은 단계에만 <빠름>이 붙는다', () => {
    const events = [event('a', 'j1', 'QUEUE_ENTER', 900), event('a', 'j1', 'ADMIT', 1_000), event('a', 'j1', 'HOLD_TRY', 1_300), event('a', 'j1', 'SALE', 9_000)];
    const [row] = rowsOf(['a'], events, [baseline('QUEUE_ENTER', 900), baseline('ADMIT', 101), baseline('HOLD_TRY', null), baseline('SALE', 99_999)]);
    expect(row!.steps).toEqual([
      { step: 'QUEUE_ENTER', atMs: 900, tookMs: 900, fast: false, togetherCount: 0 },
      { step: 'ADMIT', atMs: 1_000, tookMs: 100, fast: true, togetherCount: 0 },
      { step: 'HOLD_TRY', atMs: 1_300, tookMs: 300, fast: false, togetherCount: 0 },
      { step: 'SALE', atMs: 9_000, tookMs: null, fast: false, togetherCount: 0 },
    ]);
    // 시계가 어긋나 음수가 된 시간은 빠르다고 하지 않는다
    const [skewed] = rowsOf(['a'], [event('a', 'j', 'QUEUE_ENTER', 500), event('a', 'j', 'ADMIT', 400)], [baseline('ADMIT', 50)]);
    expect(skewed!.steps[1]).toMatchObject({ tookMs: -100, fast: false });
  });

  test('FX-T25 ⑤ 여정이 셋이면 판매까지 간 가장 이른 여정이 줄에 나오고, 판매가 없으면 가장 뒤 단계까지 간 여정이다', () => {
    const events = [
      event('a', 'early-no-sale', 'QUEUE_ENTER', 10),
      event('a', 'late-sale', 'HOLD_TRY', 2_000),
      event('a', 'late-sale', 'SALE', 9_000),
      event('a', 'first-sale', 'HOLD_TRY', 3_000),
      event('a', 'first-sale', 'HOLD_TRY', 2_500),
      event('a', 'first-sale', 'SALE', 8_000),
      event('b', 'only-queue', 'QUEUE_ENTER', 10),
      event('b', 'held', 'HOLD_TRY', 5_000),
    ];
    const rows = rowsOf(['a', 'b', 'c'], events);
    expect(rows.map((r) => [r.accountId, r.journeyCount, r.steps.map((s) => s.atMs)])).toEqual([
      ['a', 3, [2_500, 8_000]],
      ['b', 2, [5_000]],
      ['c', 0, []],
    ]);
  });
});

describe('단계 시각표 API', () => {
  let t: Awaited<ReturnType<typeof startPostSale>>;
  const [a, b, removed] = [randomUUID(), randomUUID(), randomUUID()];
  let caseId = '';
  let eventId = '';

  beforeAll(async () => {
    t = await startPostSale();
    eventId = await frozenEvent(t.store);
    await t.store.putStepBaselines(eventId, 1, [baseline('HOLD_TRY', 500)]);
    const c = await seedCase(t.store, eventId, [a, b, removed]);
    caseId = c.caseId;
    t.store.cases.get(caseId)!.members[2]!.removedAtMs = NOW;
    t.steps.rows = [
      event(a, 'journey-a', 'ADMIT', 1_000),
      event(a, 'journey-a', 'HOLD_TRY', 1_400, 'CONFLICT'),
      event(a, 'journey-a', 'HOLD_TRY', 1_900, 'HELD'),
      event(b, 'journey-b', 'HOLD_TRY', 1_300, 'HELD'),
    ];
    t.steps.behaviorRows = ['journey-a', 'journey-b'].map((journeyId) => ({ journeyId, screen: 'SEAT', atMs: SALE_START + 1_200, windowMs: 5_000, pointerMoves: 0, pointerEntropy: null, inputIntervalMeanMs: 12, inputIntervalStdMs: 0.5, scrollEvents: 0 }));
  });
  afterAll(() => t.service.close());

  test('FX-T25 ①⑥ 시각표에는 빼지 않은 계정과 고정한 범위만 있고 행동 요약과 여정 번호가 없다', async () => {
    const r = await t.send('GET', `/v1/ops/fraud-cases/${caseId}/step-times`, t.investigator());
    expect(r.status).toBe(200);
    expect(r.headers['cache-control']).toBe('no-store');
    expect(r.body.saleStartsAt).toBe(new Date(SALE_START).toISOString());
    expect(r.body.accounts.map((x: any) => [x.accountId, x.purchaseCount, x.limitPerPerson])).toEqual([[b, 3, 4], [a, 3, 4]]);
    expect(r.body.accounts[1].steps[1]).toEqual({ step: 'HOLD_TRY', atMs: 1_400, tookMs: 400, fast: true, togetherCount: 2 });
    expect(r.body.baselines).toEqual([baseline('HOLD_TRY', 500)]);
    expect(r.body.truncated).toBe(false);
    expect(JSON.stringify(r.body)).not.toMatch(/journey-|pointer|inputInterval/);
    expect(new Set(t.steps.frozen)).toEqual(new Set([(await t.store.latestSnapshot(eventId))!.frozenAtMs]));
    expect(t.access.records.at(-1)).toMatchObject({ action: 'FRAUD_CASE_STEP_TIMES', caseId, rows: 2, outcome: 'ALLOWED' });
  });

  test('FX-T25 ⑥ 펼치기는 한 계정의 것만 주고 접속기록에 남으며, 사건 밖 계정과 뺀 계정은 404다', async () => {
    const who = t.investigator();
    const r = await t.send('GET', `/v1/ops/fraud-cases/${caseId}/journeys?accountId=${a}`, who);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ accountId: a, behaviorAvailable: true });
    expect(r.body.journeys).toHaveLength(1);
    expect(r.body.journeys[0]).toMatchObject({ holdTryCount: 2, events: [{ step: 'ADMIT', atMs: 1_000, result: null }, { step: 'HOLD_TRY', atMs: 1_400, result: 'CONFLICT' }, { step: 'HOLD_TRY', atMs: 1_900, result: 'HELD' }] });
    expect(r.body.journeys[0].behaviors).toEqual([{ screen: 'SEAT', atMs: 1_200, windowMs: 5_000, pointerMoves: 0, pointerEntropy: null, inputIntervalMeanMs: 12, inputIntervalStdMs: 0.5, scrollEvents: 0 }]);
    expect(t.steps.behaviorCalls.at(-1)).toEqual({ journeyIds: ['journey-a'] });
    expect(t.access.records.at(-1)).toMatchObject({ action: 'FRAUD_MEMBER_JOURNEYS', caseId, outcome: 'ALLOWED' });
    for (const other of [randomUUID(), removed]) expect((await t.send('GET', `/v1/ops/fraud-cases/${caseId}/journeys?accountId=${other}`, who)).status).toBe(404);
  });

  test('[ASVS v5.0.0-8.2.1] FX-T25 ⑦ 지정이 없으면 403이고 거절이 접속기록에 남는다', async () => {
    for (const path of ['step-times', `journeys?accountId=${a}`]) {
      const r = await t.send('GET', `/v1/ops/fraud-cases/${caseId}/${path}`, t.investigator('commander', []));
      expect([r.status, r.body.type]).toEqual([403, `${PROBLEM_TYPE_BASE}investigator-required`]);
      expect(t.access.records.at(-1)).toMatchObject({ outcome: 'DENIED' });
    }
    expect((await t.send('GET', `/v1/ops/fraud-cases/${caseId}/journeys`, t.investigator())).status).toBe(400);
  });

  test('FX-T25 ⑦ FX-T27 ① 30일이 지나면 행동 요약 없이 단계만 주고, 1년이 지나면 410이다', async () => {
    const reducedEvent = await frozenEvent(t.store, { reduced: true });
    const c = await seedCase(t.store, reducedEvent, [a]);
    const who = t.investigator();
    const reads = t.steps.behaviorCalls.length;
    const r = await t.send('GET', `/v1/ops/fraud-cases/${c.caseId}/journeys?accountId=${a}`, who);
    expect([r.status, r.body.behaviorAvailable, r.body.journeys[0].behaviors]).toEqual([200, false, []]);
    expect(t.steps.behaviorCalls).toHaveLength(reads);
    const before = t.clock.now();
    t.clock.advance(SALE_ENDS + 366 * DAY - before);
    for (const path of ['step-times', `journeys?accountId=${a}`]) {
      const late = await t.send('GET', `/v1/ops/fraud-cases/${c.caseId}/${path}`, who);
      expect([late.status, late.body.type]).toEqual([410, `${PROBLEM_TYPE_BASE}investigation-source-expired`]);
    }
    t.clock.advance(before - t.clock.now());
  });
});
