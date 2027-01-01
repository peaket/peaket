// F011C ⑧ 다가올·진행 중 온세일 윈도우 게이지 시험(F-01-11-close 계획 §3.3·§4).
// 정본: docs/features/control-tower.md §8, docs/observability.md §5 429행(대형·중형 온세일 윈도우 안에 한도에 닿을 자원 누수 의심 SEV2).
// 계획 §3.3: 대형(LARGE)·중형(MEDIUM) 회차만 보고 T−10분~T+60분을 창으로 본다(ONSALE_WINDOW_BEFORE_MS=10분, AFTER=60분).
//   60초마다 core 목록을 [지금−70분, 지금+24시간+70분+1ms) 반열린 구간으로 읽고(창 시작이 지금부터 24시간 안이면 upcoming),
//   gauge onsale_window_active·onsale_window_upcoming(라벨 없음, 0/1)을 낸다. scale=null·SMALL은 무시하고, core 실패는 이전 값을 유지한다.
//   ClickHouse 없이 PEAKET_CORE_HTTP_URL만 있으면 돈다(기준선 갱신과 분리). 60초 주기로 시작하고 SIGTERM에 멈춘다.
// 시험 대역: core 목록 포트(OnsaleOpensSource)와 실제 Prometheus 게이지 어댑터. core HTTP 자체는 앞 조각 시험이 본다.
import { PlatformMetrics, fakeClock, validateMetricRegistry } from '@peaket/platform';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, test, vi } from 'vitest';
import {
  ONSALE_WINDOW_AFTER_MS,
  ONSALE_WINDOW_BEFORE_MS,
  ONSALE_WINDOW_TICK_MS,
  OnsaleWindowRefresher,
  PromOnsaleWindowGauge,
  onsaleWindowFromEnv,
  type BaselineOnsaleOpen,
  type OnsaleOpensSource,
} from '../src/modules/funnel-baseline/index.js';

const MIN = 60_000;
const HOUR = 60 * MIN;
const NOW = Date.parse('2026-12-10T03:00:00.000Z'); // 12:00 KST

const E = (n: number) => `019a0000-0000-7000-8000-${String(n).padStart(12, '0')}`;

class FakeCore implements OnsaleOpensSource {
  events: BaselineOnsaleOpen[] = [];
  readonly asked: [number, number][] = [];
  fail = false;
  async list(fromMs: number, toMs: number): Promise<readonly BaselineOnsaleOpen[]> {
    this.asked.push([fromMs, toMs]);
    if (this.fail) throw new Error('onsale-opens 503');
    return this.events.filter((e) => e.opensAtMs >= fromMs && e.opensAtMs < toMs);
  }
}

type Registry = PlatformMetrics['registry'];
async function gaugeValues(registry: Registry): Promise<{ active?: number; upcoming?: number }> {
  const out: { active?: number; upcoming?: number } = {};
  for (const line of (await registry.metrics()).split('\n')) {
    const m = /^onsale_window_(active|upcoming) (\S+)$/.exec(line);
    if (m) out[m[1] as 'active' | 'upcoming'] = Number(m[2]);
  }
  return out;
}

function harness() {
  const clock = fakeClock({ now: NOW });
  const core = new FakeCore();
  const registry = new PlatformMetrics('ops-svc').registry;
  const gauge = new PromOnsaleWindowGauge();
  gauge.register(registry);
  const refresher = new OnsaleWindowRefresher({ opens: core, gauge, now: () => clock.now() });
  return { clock, core, registry, gauge, refresher, values: () => gaugeValues(registry) };
}

const open = (n: number, opensAtMs: number, scale: 'LARGE' | 'MEDIUM' | 'SMALL' | null): BaselineOnsaleOpen => ({ eventId: E(n), opensAtMs, scale });

describe('F011C ⑧ 온세일 윈도우 게이지', () => {
  test('F011C ⑧-1 창은 [T−10분, T+60분)이고 core에는 [지금−70분, 지금+24시간+70분+1ms)로 물으며 LARGE·MEDIUM만 본다', async () => {
    expect(ONSALE_WINDOW_BEFORE_MS).toBe(10 * MIN);
    expect(ONSALE_WINDOW_AFTER_MS).toBe(60 * MIN);
    const h = harness();
    h.core.events.push(
      open(1, NOW - 20 * MIN, 'LARGE'), // 진행 중
      open(2, NOW + 2 * HOUR, 'MEDIUM'), // 24시간 안에 시작
      open(3, NOW, 'SMALL'), // 무시
      open(4, NOW, null), // 무시
    );

    await h.refresher.tick();

    expect(h.core.asked).toEqual([[NOW - 70 * MIN, NOW + 24 * HOUR + 70 * MIN + 1]]);
    expect(await h.values()).toEqual({ active: 1, upcoming: 1 });
    expect(await h.registry.metrics()).toContain('# TYPE onsale_window_active gauge');
    expect(await h.registry.metrics()).toContain('# TYPE onsale_window_upcoming gauge');
    expect(validateMetricRegistry(h.registry)).toEqual([]);

    // 규모를 거르지 않는 구현은 여기서 1이 된다: SMALL·null만 있는 틱은 둘 다 0이다
    h.core.events = [open(5, NOW, 'SMALL'), open(6, NOW, null)];
    await h.refresher.tick();
    expect(await h.values()).toEqual({ active: 0, upcoming: 0 });
  });

  test('F011C ⑧-2 반열림 [T−10분, T+60분)에서 시작 정각은 안, 끝 정각은 밖이며 1ms 차이로 0/1이 갈린다', async () => {
    const h = harness();
    // T−10분 정각(창 시작)은 안이다
    h.core.events = [open(1, NOW + 10 * MIN, 'LARGE')];
    await h.refresher.tick();
    expect(await h.values()).toEqual({ active: 1, upcoming: 0 });

    // 시작 1ms 전: 아직 진행 중이 아니고, 24시간 안이라 upcoming이다
    h.core.events = [open(2, NOW + 10 * MIN + 1, 'MEDIUM')];
    await h.refresher.tick();
    expect(await h.values()).toEqual({ active: 0, upcoming: 1 });

    // T+60분 정각(창 끝)은 반열림이라 밖이다
    h.core.events = [open(3, NOW - 60 * MIN, 'LARGE')];
    await h.refresher.tick();
    expect(await h.values()).toEqual({ active: 0, upcoming: 0 });

    // 끝 1ms 전은 아직 안이다
    h.core.events = [open(4, NOW - 60 * MIN + 1, 'MEDIUM')];
    await h.refresher.tick();
    expect(await h.values()).toEqual({ active: 1, upcoming: 0 });
  });

  test('F011C ⑧-3 upcoming은 지금부터 24시간 안에 창 시작이 있는지이고 24시간 정각은 포함·1ms 뒤는 뺀다', async () => {
    const h = harness();
    // 24시간 뒤 정각에 창이 시작한다(opensAt = 지금 + 24h + 10분)
    h.core.events = [open(1, NOW + 24 * HOUR + 10 * MIN, 'LARGE')];
    await h.refresher.tick();
    expect(await h.values()).toEqual({ active: 0, upcoming: 1 });

    h.core.events = [open(2, NOW + 24 * HOUR + 10 * MIN + 1, 'LARGE')];
    await h.refresher.tick();
    expect(await h.values()).toEqual({ active: 0, upcoming: 0 });
  });

  test('F011C ⑧-4 core 실패는 이전 게이지를 유지하고, 다음 성공 틱에 새 값으로 바꾼다', async () => {
    const h = harness();
    h.core.events = [open(1, NOW, 'LARGE')];
    await h.refresher.tick();
    expect(await h.values()).toEqual({ active: 1, upcoming: 0 });

    h.core.fail = true;
    h.core.events = [];
    h.clock.advance(2 * HOUR);
    await h.refresher.tick();
    expect(await h.values()).toEqual({ active: 1, upcoming: 0 });

    h.core.fail = false;
    await h.refresher.tick();
    expect(await h.values()).toEqual({ active: 0, upcoming: 0 });
  });

  test('C-T82 ① 호출을 가르는 게이지는 규모와 관계없이 티켓 오픈이 진행 중인지와, 일정을 마지막으로 읽은 시각을 낸다. 읽지 못하면 시각이 그대로다', async () => {
    const h = harness();
    const read = async () => Object.fromEntries([...(await h.registry.metrics()).matchAll(/^onsale_open_(\w+) (\S+)$/gm)].map((m) => [m[1], Number(m[2])]));
    expect(await read()).toEqual({ active: 0, checked_timestamp_seconds: 0 });
    h.core.events = [open(1, NOW - 30 * MIN, 'SMALL')];
    await h.refresher.tick();
    expect(await read()).toEqual({ active: 1, checked_timestamp_seconds: NOW / 1000 });
    h.core.events = [open(1, NOW - 60 * MIN, null)];
    await h.refresher.tick();
    expect(await read()).toEqual({ active: 0, checked_timestamp_seconds: NOW / 1000 });
    h.core.fail = true;
    h.clock.advance(MIN);
    await h.refresher.tick();
    expect(await read()).toEqual({ active: 0, checked_timestamp_seconds: NOW / 1000 });
  });

  test('F011C ⑧-5 60초마다 한 번 돌고, 59_999ms에는 돌지 않으며 stop 뒤에는 돌지 않는다', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      const h = harness();
      h.refresher.start(ONSALE_WINDOW_TICK_MS);
      await vi.advanceTimersByTimeAsync(59_999);
      expect(h.core.asked).toHaveLength(0);
      await vi.advanceTimersByTimeAsync(1);
      expect(h.core.asked).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(h.core.asked).toHaveLength(2);
      h.refresher.stop();
      await vi.advanceTimersByTimeAsync(180_000);
      expect(h.core.asked).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
    expect(ONSALE_WINDOW_TICK_MS).toBe(60_000);
  });
});

describe('F011C ⑧ 조립과 시작 파일', () => {
  const CORE = 'http://core-svc.core.svc.cluster.local:8080';
  const deps = () => ({ gauge: new PromOnsaleWindowGauge(), now: () => NOW });

  test('F011C ⑧-6 PEAKET_CORE_HTTP_URL만 있으면 ClickHouse 없이도 돌고, 없으면 돌지 않고 경고 한 줄을 남긴다', () => {
    const only = onsaleWindowFromEnv({ PEAKET_CORE_HTTP_URL: CORE }, deps());
    expect(only.refresher).toBeInstanceOf(OnsaleWindowRefresher);
    expect(only.warnings).toEqual([]);
    // ClickHouse 주소는 이 작업의 조건이 아니다
    expect(onsaleWindowFromEnv({ PEAKET_CORE_HTTP_URL: CORE, PEAKET_ANALYTICS_CLICKHOUSE_URL: 'http://ch:8123' }, deps()).refresher).toBeInstanceOf(OnsaleWindowRefresher);
    for (const env of [{}, { PEAKET_CORE_HTTP_URL: '' }]) {
      const r = onsaleWindowFromEnv(env, deps());
      expect(r.refresher).toBeNull();
      expect(r.warnings).toHaveLength(1);
      expect(r.warnings[0]).toContain('PEAKET_CORE_HTTP_URL');
    }
  });

  test('F011C ⑧-7 main.ts가 게이지를 서비스 레지스트리에 붙이고 60초 주기로 시작하며 SIGTERM에 멈춘다', () => {
    const code = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8')
      .split('\n')
      .filter((l) => !l.trimStart().startsWith('//'))
      .join('\n');
    expect(code).toMatch(/from '\.\/modules\/funnel-baseline\/index\.js'/);
    const decl = /const (\w+) = new PromOnsaleWindowGauge\(\)/.exec(code);
    expect(decl, 'new PromOnsaleWindowGauge() 선언').not.toBeNull();
    const gauge = decl![1]!;
    const registerAt = code.indexOf(`${gauge}.register(service.metrics.registry)`);
    expect(registerAt).toBeGreaterThan(-1);
    expect(registerAt).toBeGreaterThan(code.indexOf('const service = await createService('));
    const wiring = new RegExp(`const (\\w+) = onsaleWindowFromEnv\\(process\\.env,\\s*\\{([^}]*)\\}`).exec(code);
    expect(wiring, 'onsaleWindowFromEnv(process.env, { … }) 선언').not.toBeNull();
    expect(wiring![2]).toMatch(gauge === 'gauge' ? /\bgauge\b/ : new RegExp(`\\bgauge:\\s*${gauge}\\b`));
    const w = wiring![1]!;
    expect(code).toMatch(new RegExp(`for \\(const (\\w+) of ${w}\\.warnings\\) service\\.logger\\.warn\\([^;]*\\b\\1\\b`));
    expect(code).toMatch(new RegExp(`${w}\\.refresher\\??\\.start\\((60_000|ONSALE_WINDOW_TICK_MS)\\)`));
    const sigtermAt = code.indexOf("process.once('SIGTERM'");
    expect(sigtermAt).toBeGreaterThan(-1);
    expect(code.slice(sigtermAt)).toMatch(new RegExp(`${w}\\.refresher\\??\\.stop\\(\\)`));
  });
});
