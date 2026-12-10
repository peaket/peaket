// 수요 예측 식과 계산 자리·계기(ADR-0078 결정 1, POL-030, ADR-0416, C-T43).
// 정본: 예상 진입 = 구독 수 × 비율, 비율은 구독 수 0.5~2배 지난 회차의 중앙값·75번째 백분위, 10개 미만이면 2.0·3.0, 경계 10만·50만.
// 다시 계산은 판매 승인 화면·매일 09:00·T-30분이고, R1은 T-30분 예측을 덮어쓰지 않는다. 원천(core 입력·골드 비율·일정·수집)은 포트를 구현한 시험 대역이다.
import { describe, expect, test } from 'vitest';
import {
  DemandForecasts,
  DemandSourceUnavailable,
  MemoryDemandForecastStore,
  MemoryForecastIntake,
  TooManyOnsaleOpens,
  forecastRecord,
  forecastView,
  medianAndUpper,
  suggestedScaleOf,
  type DemandInputs,
  type DemandInputsSource,
  type DemandRatioHistory,
  type ForecastHistoryRow,
  type OnsaleOpensSource,
} from '../src/modules/demand-forecast/index.js';

const MIN = 60_000;
const NOW = Date.parse('2026-12-03T05:00:00.000Z'); // 14:00 KST
const E1 = '11111111-1111-4111-8111-111111111111';
const E2 = '22222222-2222-4222-8222-222222222222';

class FakeInputs implements DemandInputsSource {
  readonly data = new Map<string, DemandInputs>();
  fail = false;
  async inputs(eventId: string): Promise<DemandInputs | undefined> {
    if (this.fail) throw new DemandSourceUnavailable('core down');
    return this.data.get(eventId);
  }
}

/** 골드 뷰처럼 이 회차를 빼고 [low, high] 안만 돌려준다 */
class FakeRatio implements DemandRatioHistory {
  readonly rows: (ForecastHistoryRow & { eventId: string })[] = [];
  readonly asked: { eventId: string; low: number; high: number }[] = [];
  fail = false;
  async similar(q: { eventId: string; low: number; high: number }): Promise<readonly ForecastHistoryRow[]> {
    this.asked.push(q);
    if (this.fail) throw new DemandSourceUnavailable('clickhouse down');
    return this.rows.filter((r) => r.eventId !== q.eventId && r.subscribers30m >= q.low && r.subscribers30m <= q.high);
  }
}

class FakeOnsale implements OnsaleOpensSource {
  readonly events: { eventId: string; opensAtMs: number }[] = [];
  readonly asked: [number, number][] = [];
  maxRows = Infinity;
  async opensBetween(fromMs: number, untilMs: number) {
    this.asked.push([fromMs, untilMs]);
    const rows = this.events.filter((e) => e.opensAtMs >= fromMs && e.opensAtMs < untilMs);
    if (rows.length > this.maxRows) throw new TooManyOnsaleOpens();
    return rows;
  }
}

function harness() {
  let now = NOW;
  let n = 0;
  const inputs = new FakeInputs();
  const ratio = new FakeRatio();
  const store = new MemoryDemandForecastStore();
  const intake = new MemoryForecastIntake();
  const onsale = new FakeOnsale();
  const warnings: string[] = [];
  const forecasts = new DemandForecasts({
    inputs,
    history: ratio,
    store,
    intake,
    onsale,
    now: () => now,
    newId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`,
    warn: (f) => warnings.push(String(f.event)),
  });
  return { inputs, ratio, store, intake, onsale, forecasts, warnings, at: (ms: number) => (now = ms) };
}

const past = (subs: number, ratios: number[]) => ratios.map((r, i) => ({ eventId: `past-${subs}-${i}`, subscribers30m: subs, entrants: subs * r }));

describe('C-T43 ① 수요 예측 식(정본 값)', () => {
  test('C-T43 ① 중앙값은 짝수면 가운데 둘의 평균, 75번째 백분위는 가까운 차례다', () => {
    expect(medianAndUpper([3, 1, 4])).toEqual({ median: 3, upper: 4 });
    expect(medianAndUpper([1, 2, 3, 4])).toEqual({ median: 2.5, upper: 3 });
    expect(medianAndUpper([10])).toEqual({ median: 10, upper: 10 });
  });

  test('C-T43 ① 비슷한 지난 회차가 10개 미만이면 기본 비율 2.0·3.0이고 상단 50만 이상이면 LARGE를 제안한다', () => {
    const r = forecastRecord({ id: 'x', eventId: E1, nowMs: NOW, trigger: 'SALE_REVIEW', subscribers: 200_000, history: past(200_000, [1, 2, 3]) });
    expect(r).toMatchObject({ ratioMedian: 2, ratioUpper: 3, sampleCount: 3, expectedMedian: 400_000, expectedUpper: 600_000, suggestedScale: 'LARGE' });
    expect(forecastView(r, 'MEDIUM')).toMatchObject({ defaultRatioUsed: true, currentScale: 'MEDIUM', raiseSuggested: true, computedAt: '2026-12-03T05:00:00.000Z' });
  });

  test('C-T43 ① 10개 이상이면 지난 회차 비율을 쓰고 0.5~2배 밖 회차는 뺀다', () => {
    const history = [...past(100, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]), { subscribers30m: 49, entrants: 999 }, { subscribers30m: 201, entrants: 999 }];
    const r = forecastRecord({ id: 'x', eventId: E1, nowMs: NOW, trigger: 'DAILY', subscribers: 100, history });
    expect(r).toMatchObject({ ratioMedian: 5.5, ratioUpper: 8, sampleCount: 10, expectedMedian: 550, expectedUpper: 800, suggestedScale: 'SMALL' });
    expect(forecastView(r, 'SMALL')).toMatchObject({ defaultRatioUsed: false, raiseSuggested: false });
  });

  test('C-T43 ① 규모 경계는 10만·50만이다', () => {
    expect([99_999, 100_000, 499_999, 500_000].map(suggestedScaleOf)).toEqual(['SMALL', 'MEDIUM', 'MEDIUM', 'LARGE']);
  });
});

describe('C-T43 ② 화면 조회(SALE_REVIEW)', () => {
  test('C-T43 ② core 구독 수와 골드 비율로 계산하고, 비율 원천에는 이 회차와 0.5~2배 범위를 묻는다', async () => {
    const h = harness();
    h.inputs.data.set(E1, { subscribers: 12_500, currentScale: 'SMALL' });
    h.ratio.rows.push(...past(12_500, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]), ...past(30_000, [50]));
    const f = await h.forecasts.get(E1.toUpperCase());
    expect(h.ratio.asked).toEqual([{ eventId: E1, low: 6_250, high: 25_000 }]);
    expect(f).toEqual({
      eventId: E1,
      computedAt: '2026-12-03T05:00:00.000Z',
      trigger: 'SALE_REVIEW',
      subscribers: 12_500,
      ratioMedian: 5.5,
      ratioUpper: 8,
      sampleCount: 10,
      defaultRatioUsed: false,
      expectedMedian: 68_750,
      expectedUpper: 100_000,
      suggestedScale: 'MEDIUM',
      currentScale: 'SMALL',
      raiseSuggested: true,
    });
  });

  test('C-T43 ② 마지막 줄이 10분 안이면 새 줄을 쓰지 않고, 10분이 지나면 새 SALE_REVIEW 줄을 쓴다', async () => {
    const h = harness();
    h.inputs.data.set(E1, { subscribers: 10, currentScale: null });
    await h.forecasts.get(E1);
    h.at(NOW + 9 * MIN);
    await h.forecasts.get(E1);
    expect(h.store.rows.map((r) => r.trigger)).toEqual(['SALE_REVIEW']);
    h.at(NOW + 10 * MIN);
    await h.forecasts.get(E1);
    expect(h.store.rows.map((r) => [r.trigger, r.computedAtMs])).toEqual([
      ['SALE_REVIEW', NOW],
      ['SALE_REVIEW', NOW + 10 * MIN],
    ]);
  });

  test('C-T43 ② 구독이 없으면 비율 원천을 묻지 않고 기본 비율 0명이다', async () => {
    const h = harness();
    h.inputs.data.set(E1, { subscribers: 0, currentScale: null });
    expect(await h.forecasts.get(E1)).toMatchObject({ subscribers: 0, expectedMedian: 0, expectedUpper: 0, suggestedScale: 'SMALL', defaultRatioUsed: true, currentScale: null, raiseSuggested: false });
    expect(h.ratio.asked).toEqual([]);
  });

  test('C-T43 ② 없는 회차는 404, core·골드를 못 읽으면 503 dependency-unavailable이다', async () => {
    const h = harness();
    await expect(h.forecasts.get(E2)).rejects.toMatchObject({ slug: 'not-found', status: 404 });
    h.inputs.data.set(E1, { subscribers: 10, currentScale: null });
    h.ratio.fail = true;
    await expect(h.forecasts.get(E1)).rejects.toMatchObject({ slug: 'dependency-unavailable', status: 503, detail: 'demand-ratio-unavailable' });
    h.inputs.fail = true;
    await expect(h.forecasts.get(E1)).rejects.toMatchObject({ slug: 'dependency-unavailable', status: 503, detail: 'demand-inputs-unavailable' });
    expect(h.store.rows).toEqual([]);
  });
});

describe('C-T43 ③ T-30분 예측 고정', () => {
  test('C-T43 ③ T_MINUS_30 줄이 있으면 구독 수가 바뀌어도 그 값을 주고, 지금 규모·올리기 제안만 새로 붙인다', async () => {
    const h = harness();
    const open = NOW + 20 * MIN;
    h.onsale.events.push({ eventId: E1, opensAtMs: open });
    h.inputs.data.set(E1, { subscribers: 40_000, currentScale: 'SMALL' });
    await h.forecasts.sweep();
    h.inputs.data.set(E1, { subscribers: 0, currentScale: 'MEDIUM' });
    h.at(open + 5 * MIN);
    const f = await h.forecasts.get(E1);
    expect(f).toMatchObject({ trigger: 'T_MINUS_30', computedAt: new Date(NOW).toISOString(), subscribers: 40_000, expectedMedian: 80_000, expectedUpper: 120_000, suggestedScale: 'MEDIUM', currentScale: 'MEDIUM', raiseSuggested: false });
    expect(h.store.rows).toHaveLength(1);
  });
});

describe('C-T43 ④ 작업 바퀴(T-30분·매일 09:00)', () => {
  test('C-T43 ④ 오픈 30분 안 회차에 T_MINUS_30을 회차당 한 번 남기고 그때 예측 줄 전부를 수집 파일로 쓴다', async () => {
    const h = harness();
    h.onsale.events.push({ eventId: E1, opensAtMs: NOW + 30 * MIN - 1 }, { eventId: E2, opensAtMs: NOW + 32 * MIN });
    h.inputs.data.set(E1, { subscribers: 1_000, currentScale: 'SMALL' });
    h.inputs.data.set(E2, { subscribers: 2_000, currentScale: 'SMALL' });
    h.at(NOW - 3 * 60 * MIN);
    await h.forecasts.get(E1); // 화면 조회 줄
    h.at(NOW);
    const first = await h.forecasts.sweep();
    h.at(NOW + MIN);
    const second = await h.forecasts.sweep();
    expect(first.tMinus30).toBe(1);
    expect(second.tMinus30).toBe(0);
    expect(h.store.rows.filter((r) => r.trigger === 'T_MINUS_30').map((r) => r.eventId)).toEqual([E1]);
    expect(h.intake.files).toHaveLength(1);
    expect(h.intake.files[0]).toEqual({
      eventId: E1,
      atMs: NOW,
      rows: [
        { event_id: E1, computed_at: new Date(NOW - 3 * 60 * MIN).toISOString(), basis: 'SALE_REVIEW', subscriptions: 1_000, ratio_median: 2, ratio_upper: 3, past_rounds: 0, expected_median: 2_000, expected_upper: 3_000, proposed_tier: 'SMALL' },
        { event_id: E1, computed_at: new Date(NOW).toISOString(), basis: 'T_MINUS_30', subscriptions: 1_000, ratio_median: 2, ratio_upper: 3, past_rounds: 0, expected_median: 2_000, expected_upper: 3_000, proposed_tier: 'SMALL' },
      ],
    });
  });

  test('C-T43 ④ 09:00 KST 경계마다 오픈이 30분~30일 남은 회차에 DAILY를 하루 한 번 남긴다', async () => {
    const h = harness();
    const day = 24 * 60 * MIN;
    h.onsale.events.push({ eventId: E1, opensAtMs: NOW + 3 * day }, { eventId: E2, opensAtMs: NOW + 31 * day });
    h.inputs.data.set(E1, { subscribers: 500, currentScale: 'SMALL' });
    h.inputs.data.set(E2, { subscribers: 500, currentScale: 'SMALL' });
    await h.forecasts.sweep();
    h.at(NOW + 2 * 60 * MIN);
    await h.forecasts.sweep();
    // 다음 날 08:59 KST(= 23:59 UTC)는 같은 경계, 09:00 KST(= 00:00 UTC)는 새 경계
    h.at(Date.parse('2026-12-03T23:59:00.000Z'));
    await h.forecasts.sweep();
    h.at(Date.parse('2026-12-04T00:00:00.000Z'));
    await h.forecasts.sweep();
    expect(h.store.rows.map((r) => [r.eventId, r.trigger, new Date(r.computedAtMs).toISOString()])).toEqual([
      [E1, 'DAILY', '2026-12-03T05:00:00.000Z'],
      [E1, 'DAILY', '2026-12-04T00:00:00.000Z'],
    ]);
    expect(h.intake.files).toEqual([]);
  });

  test('C-T43 ④ 골드를 못 읽어도 작업은 기본 비율로 T_MINUS_30을 남기고 경고한다', async () => {
    const h = harness();
    h.onsale.events.push({ eventId: E1, opensAtMs: NOW + 10 * MIN });
    h.inputs.data.set(E1, { subscribers: 1_000, currentScale: 'SMALL' });
    h.ratio.fail = true;
    expect(await h.forecasts.sweep()).toMatchObject({ tMinus30: 1, failed: 0 });
    expect(h.store.rows[0]).toMatchObject({ trigger: 'T_MINUS_30', subscribers: 1_000, sampleCount: 0, ratioMedian: 2, ratioUpper: 3 });
    expect(h.warnings).toContain('demand-ratio-unavailable');
  });

  test('C-T43 ④ core 입력을 못 읽은 회차는 실패로 세고 다음 바퀴에 다시 해 남긴다', async () => {
    const h = harness();
    h.onsale.events.push({ eventId: E1, opensAtMs: NOW + 10 * MIN });
    h.inputs.data.set(E1, { subscribers: 7, currentScale: 'SMALL' });
    h.inputs.fail = true;
    expect(await h.forecasts.sweep()).toMatchObject({ tMinus30: 0, failed: 1 });
    h.inputs.fail = false;
    h.at(NOW + MIN);
    expect(await h.forecasts.sweep()).toMatchObject({ tMinus30: 1, daily: 0, failed: 0 });
    expect(h.store.rows.map((r) => [r.trigger, r.subscribers])).toEqual([['T_MINUS_30', 7]]);
  });
});

describe('C-T43 ⑤ 오픈 일정 나눠 묻기', () => {
  test('C-T43 ⑤ 행 상한에 걸린 구간은 반씩 나눠 다시 묻고 모든 회차를 처리한다', async () => {
    const h = harness();
    const day = 24 * 60 * MIN;
    h.onsale.maxRows = 2;
    for (let i = 1; i <= 5; i++) {
      const id = `00000000-0000-4000-8000-00000000000${i}`;
      h.onsale.events.push({ eventId: id, opensAtMs: NOW + i * 5 * day });
      h.inputs.data.set(id, { subscribers: 10, currentScale: null });
    }
    const r = await h.forecasts.sweep();
    expect(r).toMatchObject({ daily: 5, failed: 0 });
    expect(h.onsale.asked.length).toBeGreaterThan(2);
  });
});
