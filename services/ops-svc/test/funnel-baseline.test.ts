// OPS-140-S4-B1 퍼널 기준선 게이지 funnel_baseline_ratio{event_id, transition}(F-01-11-s4 계획 §3.3·§5.4).
// 정본: docs/observability.md §5 483행 — ops-svc가 같은 규모 회차의 중앙값(§13 기준선과 같은 골드 출처)을 내보내고, 비교할 회차가 없으면 0.8이다.
//       §13 '데이터 기반 비교 기준선' — 같은 규모·골드 최근 2년의 확정 회차, 3회 미만이면 '기준선 없음'.
// 계획 §3.3 [가정]: 60초마다 core onsale-opens로 오픈 시각이 [지금 − 90분, 지금 + 30분]인 회차를 읽고, 회차마다 한 번만 골드를 묻고,
//       목록에서 빠진 회차의 두 시계열을 지운다. core 실패는 이미 낸 게이지 유지, ClickHouse 실패는 그 회차 게이지 없음·다음 틱에 다시 묻기.
//       PEAKET_CORE_HTTP_URL·PEAKET_ANALYTICS_CLICKHOUSE_URL이 둘 다 있어야 돈다.
// 원천 두 개(core 목록·골드 중앙값)는 포트를 implements한 시험 대역이고, 게이지는 실제 Prometheus 어댑터를 레지스트리에 붙여 긁기 글로 본다.
// 골드 질의 자체(같은 규모·R1~R3·730일·현재 판)는 test-int/funnel-baseline.int.test.ts(OPS-140-S4-B2)가 실제 ClickHouse로 본다.
//
// 시험이 정한 연결 자리(구현 담당이 이 이름·꼴로 만든다. 모두 src/modules/funnel-baseline/index.ts에서 내보낸다):
// - 포트 OnsaleOpensSource.list(fromMs, toMs): core onsale-opens와 같은 반열린 구간 [fromMs, toMs)의 { eventId, opensAtMs, scale } 목록.
//   그래서 [지금 − 90분, 지금 + 30분] 닫힌 창은 list(지금 − 5_400_000, 지금 + 1_800_001)로 묻는다.
// - 포트 BaselineSource.medians({ scale, openDate }): openDate는 'YYYY-MM-DD'(회차 오픈 날). { dim: 'first_hold'|'payment_accepted', median, n }[].
// - 포트 BaselineGauge.set(eventId, transition, ratio)·remove(eventId).
// - 순수 함수 chooseBaseline(rows) → { admitted_to_first_hold: number; first_hold_to_payment_accepted: number }.
// - 응용 FunnelBaselineRefresher: 생성자 객체 하나 { opens, baselines, gauge, now }, tick(): Promise<void>(실패해도 거절하지 않는다).
// - 게이지 어댑터 PromBaselineGauge(implements BaselineGauge): register(registry)로 서비스 레지스트리에 붙인다.
// - 조립 funnelBaselineFromEnv(env, { gauge, now }) → { refresher: FunnelBaselineRefresher | null; warnings: readonly string[] }.
//   환경 값 하나라도 없으면(빈 글 포함) refresher는 null이고 경고는 한 줄이다.
import { PlatformMetrics, fakeClock, validateMetricRegistry } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import {
  FunnelBaselineRefresher,
  PromBaselineGauge,
  chooseBaseline,
  funnelBaselineFromEnv,
  type BaselineSource,
  type OnsaleOpensSource,
} from '../src/modules/funnel-baseline/index.js';

const MIN = 60_000;
// 12:00 KST. 창 [지금 − 90분, 지금 + 30분]의 모든 오픈 시각이 UTC·KST 모두 2026-12-08이라 오픈 날 계산의 시간대에 기대지 않는다
const NOW = Date.parse('2026-12-08T03:00:00.000Z');
const TODAY = '2026-12-08';
/** 계획 §3.3: 지금 − 90분 ~ 지금 + 30분 */
const BEFORE_MS = 90 * MIN;
const AFTER_MS = 30 * MIN;
/** 정본 §5 483행: 비교할 회차가 없으면 0.8 */
const DEFAULT_RATIO = 0.8;

const E_MEDIUM = '0d1f8a52-6c1e-4f6b-9a51-3b7f2c8e4a01';
const E_LARGE = '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c02';
const E_SMALL = '2b3c4d5e-6f7a-4b8c-9d0e-1f2a3b4c5d03';
const E_NOSCALE = '3c4d5e6f-7a8b-4c9d-8e1f-2a3b4c5d6e04';
const E_EDGE_FROM = '4d5e6f7a-8b9c-4d0e-9f2a-3b4c5d6e7f05';
const E_EDGE_TO = '5e6f7a8b-9c0d-4e1f-8a3b-4c5d6e7f8a06';
const E_OUT_FROM = '6f7a8b9c-0d1e-4f2a-9b4c-5d6e7f8a9b07';
const E_OUT_TO = '7a8b9c0d-1e2f-4a3b-8c5d-6e7f8a9b0c08';

type Scale = 'LARGE' | 'MEDIUM' | 'SMALL';
interface Open {
  readonly eventId: string;
  readonly opensAtMs: number;
  readonly scale: Scale | null;
}
interface MedianRow {
  readonly dim: 'first_hold' | 'payment_accepted';
  readonly median: number;
  readonly n: number;
}

/** core onsale-opens 대역: core와 같이 반열린 구간 [from, to)만 돌려주고, 물은 창을 적는다 */
class FakeCore implements OnsaleOpensSource {
  readonly events: Open[] = [];
  readonly asked: [number, number][] = [];
  fail = false;
  async list(fromMs: number, toMs: number): Promise<readonly Open[]> {
    this.asked.push([fromMs, toMs]);
    if (this.fail) throw new Error('onsale-schedule-http-503');
    return this.events.filter((e) => e.opensAtMs >= fromMs && e.opensAtMs < toMs);
  }
}

/** 골드 중앙값 대역: 규모마다 정해 둔 줄을 돌려주고, 물은 것을 적는다. failScales의 규모는 ClickHouse 실패처럼 던진다 */
class FakeGold implements BaselineSource {
  readonly byScale = new Map<Scale, readonly MedianRow[]>();
  readonly asked: { scale: Scale; openDate: string }[] = [];
  readonly failScales = new Set<Scale>();
  async medians(q: { scale: Scale; openDate: string }): Promise<readonly MedianRow[]> {
    this.asked.push({ scale: q.scale, openDate: q.openDate });
    if (this.failScales.has(q.scale)) throw new Error('clickhouse 503');
    return this.byScale.get(q.scale) ?? [];
  }
}

type Registry = PlatformMetrics['registry'];
interface Series {
  readonly eventId: string;
  readonly transition: string;
  readonly value: number;
}

/** 긁기 글에서 funnel_baseline_ratio 시계열만 읽는다. 라벨은 event_id·transition 둘뿐이어야 한다 */
async function baselineSeries(registry: Registry): Promise<Series[]> {
  const out: Series[] = [];
  for (const line of (await registry.metrics()).split('\n')) {
    const m = /^funnel_baseline_ratio\{([^}]*)\} (\S+)$/.exec(line);
    if (!m) continue;
    const labels = Object.fromEntries([...m[1]!.matchAll(/([a-zA-Z_][a-zA-Z0-9_]*)="([^"]*)"/g)].map((x) => [x[1]!, x[2]!]));
    expect(Object.keys(labels).sort()).toEqual(['event_id', 'transition']);
    out.push({ eventId: labels.event_id!, transition: labels.transition!, value: Number(m[2]) });
  }
  return out.sort((a, b) => a.eventId.localeCompare(b.eventId) || a.transition.localeCompare(b.transition));
}

/** 한 회차의 두 시계열(정렬 순서: admitted_to_first_hold, first_hold_to_payment_accepted) */
const both = (eventId: string, firstHold: number, paymentAccepted: number): Series[] => [
  { eventId, transition: 'admitted_to_first_hold', value: firstHold },
  { eventId, transition: 'first_hold_to_payment_accepted', value: paymentAccepted },
];
const sorted = (rows: Series[]): Series[] => [...rows].sort((a, b) => a.eventId.localeCompare(b.eventId) || a.transition.localeCompare(b.transition));

function harness() {
  const clock = fakeClock({ now: NOW });
  const core = new FakeCore();
  const gold = new FakeGold();
  const registry = new PlatformMetrics('ops-svc').registry;
  const gauge = new PromBaselineGauge();
  gauge.register(registry);
  const refresher = new FunnelBaselineRefresher({ opens: core, baselines: gold, gauge, now: () => clock.now() });
  return { clock, core, gold, registry, refresher, series: () => baselineSeries(registry) };
}

/** 정본 예: 같은 규모 확정 회차 0.62·0.70·0.91의 중앙값 0.70(n 3), 결제 접수 쪽은 0.55(n 5) */
const MEDIUM_ROWS: readonly MedianRow[] = [
  { dim: 'first_hold', median: 0.7, n: 3 },
  { dim: 'payment_accepted', median: 0.55, n: 5 },
];

describe('OPS-140-S4-B1 기준선 고르기 chooseBaseline', () => {
  test('OPS-140-S4-B1 ① 같은 규모 회차가 2개면 중앙값이 있어도 기본값 0.8이고, 3개면 그 중앙값이다', () => {
    expect(chooseBaseline([{ dim: 'first_hold', median: 0.66, n: 2 }, { dim: 'payment_accepted', median: 0.45, n: 2 }])).toEqual({
      admitted_to_first_hold: DEFAULT_RATIO,
      first_hold_to_payment_accepted: DEFAULT_RATIO,
    });
    expect(chooseBaseline([{ dim: 'first_hold', median: 0.7, n: 3 }, { dim: 'payment_accepted', median: 0.45, n: 3 }])).toEqual({
      admitted_to_first_hold: 0.7,
      first_hold_to_payment_accepted: 0.45,
    });
  });

  test('OPS-140-S4-B1 ② 두 전이를 따로 고른다: 첫 홀드는 n 3이라 중앙값, 결제 접수는 n 2라 기본값, 줄이 없는 전이도 기본값이다', () => {
    expect(chooseBaseline([{ dim: 'first_hold', median: 0.7, n: 3 }, { dim: 'payment_accepted', median: 0.45, n: 2 }])).toEqual({
      admitted_to_first_hold: 0.7,
      first_hold_to_payment_accepted: DEFAULT_RATIO,
    });
    expect(chooseBaseline([{ dim: 'payment_accepted', median: 0.55, n: 5 }])).toEqual({
      admitted_to_first_hold: DEFAULT_RATIO,
      first_hold_to_payment_accepted: 0.55,
    });
    expect(chooseBaseline([])).toEqual({ admitted_to_first_hold: DEFAULT_RATIO, first_hold_to_payment_accepted: DEFAULT_RATIO });
  });
});

describe('OPS-140-S4-B1 기준선 게이지 갱신 FunnelBaselineRefresher', () => {
  test('OPS-140-S4-B1 ①② 같은 규모 중앙값과 기본값을 회차·전이마다 게이지로 내고, 골드에는 회차의 규모와 오픈 날로 묻는다', async () => {
    const h = harness();
    h.gold.byScale.set('MEDIUM', MEDIUM_ROWS);
    h.gold.byScale.set('LARGE', [
      { dim: 'first_hold', median: 0.66, n: 2 },
      { dim: 'payment_accepted', median: 0.45, n: 2 },
    ]);
    h.core.events.push({ eventId: E_MEDIUM, opensAtMs: NOW + 10 * MIN, scale: 'MEDIUM' }, { eventId: E_LARGE, opensAtMs: NOW - 20 * MIN, scale: 'LARGE' });

    await h.refresher.tick();

    expect(await h.series()).toEqual(sorted([...both(E_MEDIUM, 0.7, 0.55), ...both(E_LARGE, DEFAULT_RATIO, DEFAULT_RATIO)]));
    expect([...h.gold.asked].sort((a, b) => a.scale.localeCompare(b.scale))).toEqual([
      { scale: 'LARGE', openDate: TODAY },
      { scale: 'MEDIUM', openDate: TODAY },
    ]);
    expect(await h.registry.metrics()).toContain('# TYPE funnel_baseline_ratio gauge');
    expect(validateMetricRegistry(h.registry)).toEqual([]);
  });

  test('OPS-140-S4-B1 ③ core에 묻는 창은 [지금 − 90분, 지금 + 30분]이고(반열린 구간이라 끝은 +1ms), 경계 위 회차는 들고 1ms 밖은 빠진다', async () => {
    const h = harness();
    h.gold.byScale.set('MEDIUM', MEDIUM_ROWS);
    h.core.events.push(
      { eventId: E_EDGE_FROM, opensAtMs: NOW - BEFORE_MS, scale: 'MEDIUM' },
      { eventId: E_EDGE_TO, opensAtMs: NOW + AFTER_MS, scale: 'MEDIUM' },
      { eventId: E_OUT_FROM, opensAtMs: NOW - BEFORE_MS - 1, scale: 'MEDIUM' },
      { eventId: E_OUT_TO, opensAtMs: NOW + AFTER_MS + 1, scale: 'MEDIUM' },
    );

    await h.refresher.tick();

    expect(h.core.asked).toEqual([[NOW - 5_400_000, NOW + 1_800_001]]);
    expect(await h.series()).toEqual(sorted([...both(E_EDGE_FROM, 0.7, 0.55), ...both(E_EDGE_TO, 0.7, 0.55)]));
  });

  test('OPS-140-S4-B1 ④ 틱이 여러 번 돌아도 한 회차는 골드를 한 번만 묻고, 창은 매 틱 지금 기준으로 다시 묻는다', async () => {
    const h = harness();
    h.gold.byScale.set('MEDIUM', MEDIUM_ROWS);
    h.core.events.push({ eventId: E_MEDIUM, opensAtMs: NOW + 25 * MIN, scale: 'MEDIUM' });

    await h.refresher.tick();
    h.clock.advance(60_000);
    await h.refresher.tick();
    h.clock.advance(60_000);
    await h.refresher.tick();

    expect(h.gold.asked).toEqual([{ scale: 'MEDIUM', openDate: TODAY }]);
    expect(h.core.asked).toEqual([
      [NOW - 5_400_000, NOW + 1_800_001],
      [NOW + 60_000 - 5_400_000, NOW + 60_000 + 1_800_001],
      [NOW + 120_000 - 5_400_000, NOW + 120_000 + 1_800_001],
    ]);
    expect(await h.series()).toEqual(both(E_MEDIUM, 0.7, 0.55));
  });

  test('OPS-140-S4-B1 ⑤ 창에서 빠진 회차(시간이 지나 90분을 넘김·목록에서 사라짐)의 두 시계열은 지워지고 남은 회차는 그대로다', async () => {
    const h = harness();
    h.gold.byScale.set('MEDIUM', MEDIUM_ROWS);
    h.gold.byScale.set('SMALL', [
      { dim: 'first_hold', median: 0.62, n: 4 },
      { dim: 'payment_accepted', median: 0.5, n: 4 },
    ]);
    h.core.events.push(
      { eventId: E_EDGE_FROM, opensAtMs: NOW - BEFORE_MS, scale: 'MEDIUM' },
      { eventId: E_SMALL, opensAtMs: NOW, scale: 'SMALL' },
      { eventId: E_MEDIUM, opensAtMs: NOW + 5 * MIN, scale: 'MEDIUM' },
    );
    await h.refresher.tick();
    expect(await h.series()).toEqual(sorted([...both(E_EDGE_FROM, 0.7, 0.55), ...both(E_SMALL, 0.62, 0.5), ...both(E_MEDIUM, 0.7, 0.55)]));

    // 60초 뒤 E_EDGE_FROM은 오픈 91분 뒤라 창 밖이고, E_SMALL은 core 목록에서 사라졌다(취소 등)
    h.clock.advance(60_000);
    h.core.events.splice(h.core.events.findIndex((e) => e.eventId === E_SMALL), 1);
    await h.refresher.tick();

    expect(await h.series()).toEqual(both(E_MEDIUM, 0.7, 0.55));
  });

  test('OPS-140-S4-B1 ⑥ core 목록을 못 읽은 틱은 아무것도 바꾸지 않는다: 이미 낸 게이지가 그대로고 골드도 다시 묻지 않는다', async () => {
    const h = harness();
    h.gold.byScale.set('MEDIUM', MEDIUM_ROWS);
    h.core.events.push({ eventId: E_MEDIUM, opensAtMs: NOW - BEFORE_MS, scale: 'MEDIUM' });
    await h.refresher.tick();
    const before = await h.series();
    expect(before).toEqual(both(E_MEDIUM, 0.7, 0.55));

    // 실패한 틱 동안 시간이 흘러 회차가 창 밖이 되었어도 목록을 모르니 지우지 않는다
    h.core.fail = true;
    h.clock.advance(60_000);
    await h.refresher.tick();

    expect(await h.series()).toEqual(before);
    expect(h.gold.asked).toEqual([{ scale: 'MEDIUM', openDate: TODAY }]);
  });

  test('OPS-140-S4-B1 ⑦ ClickHouse를 못 읽은 회차는 게이지가 없고(기본값을 지어내지 않는다) 다음 틱에 다시 물어 낸다', async () => {
    const h = harness();
    h.gold.byScale.set('MEDIUM', MEDIUM_ROWS);
    h.gold.byScale.set('LARGE', [
      { dim: 'first_hold', median: 0.58, n: 7 },
      { dim: 'payment_accepted', median: 0.61, n: 7 },
    ]);
    h.gold.failScales.add('LARGE');
    h.core.events.push({ eventId: E_LARGE, opensAtMs: NOW + 5 * MIN, scale: 'LARGE' }, { eventId: E_MEDIUM, opensAtMs: NOW + 6 * MIN, scale: 'MEDIUM' });

    await h.refresher.tick();
    expect(await h.series()).toEqual(both(E_MEDIUM, 0.7, 0.55));

    h.gold.failScales.delete('LARGE');
    h.clock.advance(60_000);
    await h.refresher.tick();

    expect(await h.series()).toEqual(sorted([...both(E_LARGE, 0.58, 0.61), ...both(E_MEDIUM, 0.7, 0.55)]));
    expect(h.gold.asked.filter((q) => q.scale === 'LARGE')).toEqual([
      { scale: 'LARGE', openDate: TODAY },
      { scale: 'LARGE', openDate: TODAY },
    ]);
    expect(h.gold.asked.filter((q) => q.scale === 'MEDIUM')).toHaveLength(1);
  });

  test('OPS-140-S4-B1 ⑧ 규모(scale)가 null인 회차는 골드를 묻지 않고 두 전이 모두 기본값 0.8이다', async () => {
    const h = harness();
    h.gold.byScale.set('MEDIUM', MEDIUM_ROWS);
    h.core.events.push({ eventId: E_NOSCALE, opensAtMs: NOW + 15 * MIN, scale: null });

    await h.refresher.tick();

    expect(await h.series()).toEqual(both(E_NOSCALE, DEFAULT_RATIO, DEFAULT_RATIO));
    expect(h.gold.asked).toEqual([]);
  });
});

describe('OPS-140-S4-B1 조립 funnelBaselineFromEnv', () => {
  const CORE = 'http://core-svc.peaket.svc:8080';
  const CH = 'http://clickhouse.analytics.svc:8123';
  const deps = () => ({ gauge: new PromBaselineGauge(), now: () => NOW });

  test('OPS-140-S4-B1 ⑨ PEAKET_CORE_HTTP_URL·PEAKET_ANALYTICS_CLICKHOUSE_URL이 둘 다 있을 때만 갱신 작업을 만들고 경고가 없다', () => {
    const r = funnelBaselineFromEnv({ PEAKET_CORE_HTTP_URL: CORE, PEAKET_ANALYTICS_CLICKHOUSE_URL: CH }, deps());
    expect(r.refresher).toBeInstanceOf(FunnelBaselineRefresher);
    expect(r.warnings).toEqual([]);
  });

  test.each([
    { name: 'core 주소 없음', env: { PEAKET_ANALYTICS_CLICKHOUSE_URL: CH }, missing: ['PEAKET_CORE_HTTP_URL'] },
    { name: 'ClickHouse 주소 없음', env: { PEAKET_CORE_HTTP_URL: CORE }, missing: ['PEAKET_ANALYTICS_CLICKHOUSE_URL'] },
    { name: 'core 주소가 빈 글', env: { PEAKET_CORE_HTTP_URL: '', PEAKET_ANALYTICS_CLICKHOUSE_URL: CH }, missing: ['PEAKET_CORE_HTTP_URL'] },
    { name: '둘 다 없음', env: {}, missing: ['PEAKET_CORE_HTTP_URL', 'PEAKET_ANALYTICS_CLICKHOUSE_URL'] },
  ])('OPS-140-S4-B1 ⑨ 환경 값 하나라도 없으면($name) 돌지 않고 빠진 이름을 적은 경고 한 줄만 남긴다', ({ env, missing }) => {
    const r = funnelBaselineFromEnv(env, deps());
    expect(r.refresher).toBeNull();
    expect(r.warnings).toHaveLength(1);
    for (const name of missing) expect(r.warnings[0]).toContain(name);
  });
});
