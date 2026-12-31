// T-30분 점검의 규모별 판정(control-tower §2 '소형 회차는 … 판정에서 빼고 표시만 한다', C-T25 ①, ADR-0054 결정 10).
import { randomUUID } from 'node:crypto';
import { expect, test } from 'vitest';
import { MemoryJudgementStore, READINESS_ITEMS, ReadinessService, ReadinessSourceUnavailable, scheduleOf, type ReadinessProbe, type SaleScheduleSource } from '../src/modules/readiness/index.js';
import { MemoryAuditChain } from '../src/modules/audit/index.js';

const OPENS = Date.parse('2026-12-31T11:00:00.000Z');
const T30 = OPENS - 30 * 60_000;
/** 진행 중인 배포가 남아 있고 나머지는 모두 통과한 점검 */
const probe: ReadinessProbe = { check: async () => READINESS_ITEMS.map(({ key, group }) => ({ key, group, status: key === 'deployments' ? 'fail' : 'pass' })) };

function serviceFor(schedules: SaleScheduleSource) {
  return new ReadinessService({ schedules, probe, judgements: new MemoryJudgementStore(new MemoryAuditChain()), now: () => T30, accountRef: () => 'ref' });
}
const coreAnswer = (scale?: string): SaleScheduleSource => ({ get: async () => scheduleOf({ opensAtMs: OPENS, saleEndsAtMs: OPENS + 3_600_000, ...(scale ? { scale } : {}) }) });

test.each([
  ['LARGE', 'fail', 'no-go'],
  ['MEDIUM', 'fail', 'no-go'],
  ['SMALL', 'display-only', 'go'],
  [undefined, 'fail', 'no-go'],
])('C-T25 ① 규모 %s 회차의 진행 중 배포는 %s이고 판정은 %s다', async (scale, status, verdict) => {
  const service = serviceFor(coreAnswer(scale));
  const eventId = randomUUID();
  for (const { items, preview } of [await service.view(eventId), await service.checklist(eventId, T30)]) {
    expect(items.find((i) => i.key === 'deployments')?.status).toBe(status);
    expect(preview.verdict).toBe(verdict);
  }
  expect((await service.judge(eventId, { accountId: 'a', recommendedReasons: {} })).verdict).toBe(verdict);
});

test('C-T25 ① 위젯 흐름은 판매 설정을 못 읽어도 항목을 보내고, 규모를 몰라 배포를 판정에 넣는다', async () => {
  const service = serviceFor({ get: async () => Promise.reject(new ReadinessSourceUnavailable('core')) });
  expect((await service.checklist(randomUUID(), T30)).preview.failedRequired).toEqual(['deployments']);
});

test.each([
  ['MEDIUM', 'LARGE', 'fail'],
  ['MEDIUM', 'MEDIUM', 'pass'],
  ['LARGE', 'SMALL', 'pass'],
  [undefined, 'SMALL', 'unknown'],
] as const)('C-T25 ① 규모 %s 회차의 수요 예측 상단이 %s 등급에 들면 권고 항목은 %s다(ADR-0078)', async (scale, suggestedScale, status) => {
  const forecasts = { latest: async () => ({ expectedUpper: 150_000, suggestedScale, computedAtMs: T30 }) };
  const service = new ReadinessService({ schedules: coreAnswer(scale), probe, forecasts, judgements: new MemoryJudgementStore(new MemoryAuditChain()), now: () => T30, accountRef: () => 'ref' });
  const { items } = await service.view(randomUUID());
  expect(items.find((i) => i.key === 'demand-forecast')).toMatchObject({ group: 'recommended', status });
  expect(items).toHaveLength(READINESS_ITEMS.length);
});

test('C-T25 ① 예측 줄이 없거나 읽지 못하면 통과로 보이지 않고, 다른 항목은 그대로 보인다', async () => {
  const statusWith = async (latest: () => Promise<undefined>) => {
    const service = new ReadinessService({ schedules: coreAnswer('SMALL'), probe, forecasts: { latest }, judgements: new MemoryJudgementStore(new MemoryAuditChain()), now: () => T30, accountRef: () => 'ref' });
    const { items, preview } = await service.view(randomUUID());
    expect(preview.verdict).toBe('go');
    return items.find((i) => i.key === 'demand-forecast');
  };
  expect(await statusWith(async () => undefined)).toMatchObject({ status: 'unknown', reason: 'no-sample' });
  expect(await statusWith(async () => Promise.reject(new Error('DB')))).toMatchObject({ status: 'unknown', reason: 'source-unavailable' });
});
