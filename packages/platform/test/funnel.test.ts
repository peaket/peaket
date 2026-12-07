// 퍼널 단계 카운터 도우미 FunnelStageSignals의 단위 시험(OPS-140-S4-M1, F-01-11-s4).
// 정본: docs/observability.md §5 '처리량 급감 신호'(지표 funnel_stage_total{event_id, stage}, 다섯 단계), §8 허용 라벨(event_id는 진행 중 온세일만).
// 계획: docs/review/plans/F-01-11-s4.md §3.1(공개 인터페이스, 시계열 지우기 [가정] 24시간)·§5.4 M1.
// 지우기 시각은 가짜 시계로 재고, 상수(24시간)와 다른 값(2시간)으로도 한 번 잰다. 결과는 긁기 글(registry.metrics())로 본다.
import { Registry } from '@prometheus-io/client';
import { describe, expect, test } from 'vitest';
import { FUNNEL_STAGES, FunnelStageSignals, fakeClock, type FunnelStage } from '../src/index.js';

/** 정본 §5 481행의 다섯 단계(차례 그대로) */
const CANON_STAGES = ['admitted', 'first_hold', 'payment_accepted', 'approved', 'issued'];
const E1 = '0190f3a1-7c2e-7a00-8000-0000000000e1';
const E2 = '0190f3a1-7c2e-7a00-8000-0000000000e2';
const HOUR = 3_600_000;

interface Sample {
  labels: Record<string, string>;
  value: number;
}

/** 긁기 글에서 funnel_stage_total 표본만(라벨 전부와 값) */
async function samples(registry: Registry): Promise<Sample[]> {
  const out: Sample[] = [];
  for (const line of (await registry.metrics()).split('\n')) {
    const m = /^funnel_stage_total\{([^}]*)\} (\S+)$/.exec(line);
    if (!m) continue;
    const labels = Object.fromEntries([...m[1]!.matchAll(/(\w+)="([^"]*)"/g)].map((x) => [x[1]!, x[2]!]));
    out.push({ labels, value: Number(m[2]) });
  }
  return out.sort((a, b) => JSON.stringify(a.labels).localeCompare(JSON.stringify(b.labels)));
}

function harness(o: { stages?: readonly FunnelStage[]; expireAfterMs?: number } = {}) {
  const clock = fakeClock();
  const registry = new Registry();
  const signals = new FunnelStageSignals({ stages: o.stages ?? ['first_hold', 'payment_accepted'], now: clock.now, ...(o.expireAfterMs === undefined ? {} : { expireAfterMs: o.expireAfterMs }) });
  expect(signals.register(registry)).toBe(signals);
  return { clock, registry, signals };
}

describe('OPS-140-S4-M1 퍼널 단계 카운터', () => {
  test('OPS-140-S4-M1 ⓪ 단계 목록은 정본의 다섯 단계와 차례가 같다', () => {
    expect([...FUNNEL_STAGES]).toEqual(CANON_STAGES);
  });

  test('OPS-140-S4-M1 ① 센 만큼 funnel_stage_total{event_id, stage}가 오르고 라벨은 둘뿐이다', async () => {
    const { registry, signals } = harness();
    signals.count(E1, 'first_hold');
    signals.count(E1, 'first_hold');
    signals.count(E1, 'payment_accepted');
    signals.count(E2, 'first_hold');
    expect(await samples(registry)).toEqual([
      { labels: { event_id: E1, stage: 'first_hold' }, value: 2 },
      { labels: { event_id: E1, stage: 'payment_accepted' }, value: 1 },
      { labels: { event_id: E2, stage: 'first_hold' }, value: 1 },
    ]);
  });

  test('OPS-140-S4-M1 ② stages 밖 단계와 UUID 꼴이 아닌 eventId는 시계열을 만들지 않는다', async () => {
    const { registry, signals } = harness({ stages: ['admitted'] });
    signals.count(E1, 'first_hold');
    signals.count(E1, 'issued');
    for (const bad of ['', 'evt-1', 'not-a-uuid', `${E1}x`, E1.replaceAll('-', '')]) signals.count(bad, 'admitted');
    expect(await samples(registry)).toEqual([]);
    signals.count(E1, 'admitted');
    expect(await samples(registry)).toEqual([{ labels: { event_id: E1, stage: 'admitted' }, value: 1 }]);
  });

  test('OPS-140-S4-M1 ③ expireAfterMs 2시간이면 마지막 셈 뒤 7_199_999ms에 남고 7_200_000ms에 없다', async () => {
    const { clock, registry, signals } = harness({ expireAfterMs: 7_200_000 });
    signals.count(E1, 'first_hold');
    // 마지막 셈이 기준이다: 1시간 뒤 다시 세면 그때부터 잰다
    clock.advance(HOUR);
    signals.count(E1, 'payment_accepted');
    clock.advance(7_199_999);
    expect(await samples(registry)).toEqual([
      { labels: { event_id: E1, stage: 'first_hold' }, value: 1 },
      { labels: { event_id: E1, stage: 'payment_accepted' }, value: 1 },
    ]);
    clock.advance(1);
    expect(await samples(registry)).toEqual([]);
  });

  test('OPS-140-S4-M1 ④ 기본값이면 86_399_999ms에 남고 86_400_000ms에 없다', async () => {
    const { clock, registry, signals } = harness();
    signals.count(E1, 'first_hold');
    clock.advance(86_399_999);
    expect(await samples(registry)).toEqual([{ labels: { event_id: E1, stage: 'first_hold' }, value: 1 }]);
    clock.advance(1);
    expect(await samples(registry)).toEqual([]);
  });

  test('OPS-140-S4-M1 ⑤ 지운 회차 밖의 회차는 그대로 남고 지운 회차는 다시 세면 1부터다', async () => {
    const { clock, registry, signals } = harness({ expireAfterMs: 7_200_000 });
    signals.count(E1, 'first_hold');
    clock.advance(HOUR);
    signals.count(E2, 'first_hold');
    signals.count(E2, 'first_hold');
    clock.advance(HOUR);
    // E1은 2시간 지나 지워지고, E2는 1시간이라 남는다. 지우기는 셈(count) 때도 일어난다
    signals.count(E2, 'payment_accepted');
    expect(await samples(registry)).toEqual([
      { labels: { event_id: E2, stage: 'first_hold' }, value: 2 },
      { labels: { event_id: E2, stage: 'payment_accepted' }, value: 1 },
    ]);
    signals.count(E1, 'first_hold');
    expect((await samples(registry)).find((s) => s.labels.event_id === E1)).toEqual({ labels: { event_id: E1, stage: 'first_hold' }, value: 1 });
  });

  test('OPS-140-S4-M1 ⑥ count는 어떤 입력에도 던지지 않는다', () => {
    const { signals } = harness({ stages: ['first_hold'] });
    expect(() => signals.count('', 'first_hold')).not.toThrow();
    expect(() => signals.count(E1, 'approved')).not.toThrow();
    // type-escape: 타입 밖 값(자바스크립트 호출자·역직렬화 값)이 와도 본 흐름을 깨지 않는지 본다 OPS-140-S4-M1
    expect(() => signals.count(undefined as unknown as string, 'bogus' as unknown as FunnelStage)).not.toThrow();
    expect(() => signals.count(E1, 'first_hold')).not.toThrow();
  });
});
