// 추가 오픈의 판매 전 점검과 Go/No-Go 판정(ADR-0719 결정 4, ADR-0721 결정 3, docs/features/extra-open.md §3, 시험 XO-T14).
import { randomUUID } from 'node:crypto';
import { expect, test } from 'vitest';
import { MemoryAuditChain } from '../src/modules/audit/index.js';
import { MemoryJudgementStore, READINESS_ITEMS, ReadinessService, scheduleOf } from '../src/modules/readiness/index.js';

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const OPENS = Date.parse('2027-01-10T11:00:00.000Z');
const EXTRA = OPENS + 5 * DAY;

function harness() {
  const state = { now: OPENS, failing: undefined as string | undefined };
  const service = new ReadinessService({
    schedules: { get: async () => scheduleOf({ opensAtMs: OPENS, saleEndsAtMs: OPENS + 20 * DAY, scale: 'MEDIUM', extraOpenAtMs: EXTRA }) },
    probe: { check: async () => READINESS_ITEMS.map(({ key, group }) => ({ key, group, status: key === state.failing ? 'fail' : 'pass' })) },
    forecasts: { latest: async () => ({ expectedUpper: 900_000, suggestedScale: 'LARGE', computedAtMs: OPENS }) },
    judgements: new MemoryJudgementStore(new MemoryAuditChain()),
    now: () => state.now,
    accountRef: () => 'ref',
  });
  const eventId = randomUUID();
  return {
    state,
    view: (now: number) => ((state.now = now), service.view(eventId)),
    judge: (now: number, recommendedReasons = {}) => ((state.now = now), service.judge(eventId, { accountId: 'a', recommendedReasons })),
  };
}

test.each([
  ['첫 오픈 30분 전', OPENS - 30 * MIN, 't30', OPENS, false],
  ['첫 오픈 직후 10분', OPENS + 10 * MIN - 1, 't0', OPENS, false],
  ['첫 오픈이 지난 뒤', OPENS + 10 * MIN, 'live', EXTRA, true],
  ['추가 오픈 30분 전의 직전', EXTRA - 30 * MIN - 1, 'live', EXTRA, true],
  ['추가 오픈 30분 전', EXTRA - 30 * MIN, 't30', EXTRA, true],
  ['추가 오픈 정각', EXTRA, 't0', EXTRA, true],
  ['추가 오픈 10분 뒤', EXTRA + 10 * MIN, 'live', EXTRA, true],
])('XO-T14 ① %s에는 단계와 점검할 오픈이 맞고, 판정 시간은 그 오픈의 30분 전부터 20분 전까지다', async (_name, now, stage, atMs, isExtra) => {
  const v = await harness().view(now);
  expect(v).toMatchObject({ stage, opening: { atMs, isExtra }, window: { fromMs: atMs - 30 * MIN, untilMs: atMs - 20 * MIN } });
});

test('XO-T14 ② 추가 오픈의 판정도 같은 항목으로 서버가 정하고, 시간 밖에는 받지 않는다', async () => {
  const h = harness();
  h.state.failing = 'payment-provider';
  expect(await h.judge(EXTRA - 25 * MIN)).toMatchObject({ verdict: 'no-go', failedRequired: ['payment-provider'] });
  h.state.failing = undefined;
  expect(await h.judge(EXTRA - 20 * MIN)).toMatchObject({ verdict: 'go', sequence: 2 });
  for (const now of [EXTRA - 30 * MIN - 1, EXTRA - 20 * MIN + 1]) await expect(h.judge(now)).rejects.toMatchObject({ type: 'judgement-window-closed' });
});

test('XO-T14 ③ 첫 오픈의 Go는 추가 오픈의 판정으로 보이지 않는다', async () => {
  const h = harness();
  await h.judge(OPENS - 25 * MIN, { 'demand-forecast': '규모를 올렸다' });
  expect((await h.view(OPENS)).lastJudgement?.verdict).toBe('go');
  expect((await h.view(EXTRA - 25 * MIN)).lastJudgement).toBeUndefined();
  await h.judge(EXTRA - 25 * MIN);
  expect((await h.view(EXTRA)).lastJudgement).toMatchObject({ verdict: 'go', sequence: 2 });
});

test('XO-T14 ④ 첫 오픈의 수요 예측으로 추가 오픈을 재지 않는다', async () => {
  const h = harness();
  const forecastAt = async (now: number) => (await h.view(now)).items.find((i) => i.key === 'demand-forecast');
  expect(await forecastAt(OPENS - 25 * MIN)).toMatchObject({ status: 'fail' });
  expect(await forecastAt(EXTRA - 25 * MIN)).toEqual({ key: 'demand-forecast', group: 'recommended', status: 'unknown', reason: 'extra-open-not-forecast' });
});
