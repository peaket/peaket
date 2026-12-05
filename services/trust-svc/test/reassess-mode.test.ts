// trust-svc 재평가 모드(F-04-21-consume, 계획 §3.4·§6.1). 명령 5의 BOT_LEVEL 값에서 reassessMode를 읽는다.
// 값이 없거나 틀리면 SHADOW이고, OFF는 판정·격리·중복 표시를 모두 하지 않는다. 모드 어댑터는 진짜 SettingsStore로 돈다.
import { fakeClock, SettingsStore, type SettingChanged } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import { AT_MS, candidate, KEY, load, member, need, type ReassessMode, UUID } from './reassess-support.js';

const KEY_NAME = 'PLATFORM:BOT_LEVEL:';

function botLevel(reassessMode: unknown, version: number): SettingChanged {
  return {
    commandId: `cmd-${version}`,
    key: 'BOT_LEVEL',
    scope: 'PLATFORM',
    value: { level: 'STANDARD', reassessMode },
    expiresAt: null,
    actor: UUID,
    occurredAt: version,
    eventKey: KEY(version),
  };
}

async function adapters() {
  const setting = need(await load<Record<string, unknown>>('../src/modules/scoring/adapters/reassess-mode-setting.js'), 'reassess-mode-setting 모듈');
  const app = need(await load<Record<string, unknown>>('../src/modules/scoring/application/consume-trust-candidate.js'), 'consume-trust-candidate 모듈');
  const memory = need(await load<Record<string, unknown>>('../src/modules/scoring/adapters/memory-candidate-dedupe.js'), 'memory-candidate-dedupe 모듈');
  const BotLevel = member<new (settings: Pick<SettingsStore, 'get'>) => { mode(): ReassessMode }>(setting, 'BotLevelReassessMode', 'reassess-mode-setting.ts');
  return { BotLevel, app, memory };
}

describe('F-04-21-consume 재평가 모드', () => {
  test('F-04-21-consume OFF는 판정·격리를 내지 않고, 설정이 없거나 틀리면 SHADOW다', async () => {
    const { BotLevel } = await adapters();
    const clock = fakeClock({ now: AT_MS });
    const settings = new SettingsStore(clock);
    const mode = new BotLevel(settings);

    // 설정 없음
    expect(mode.mode()).toBe('SHADOW');
    // 모르는 값·꼴 틀림
    settings.apply(KEY_NAME, botLevel('SHADOWISH', 9));
    expect(mode.mode()).toBe('SHADOW');
    settings.apply(KEY_NAME, botLevel(1, 10));
    expect(mode.mode()).toBe('SHADOW');
    // 계약 값
    settings.apply(KEY_NAME, botLevel('SHADOW', 11));
    expect(mode.mode()).toBe('SHADOW');
    settings.apply(KEY_NAME, botLevel('ENFORCE', 12));
    expect(mode.mode()).toBe('ENFORCE');
    settings.apply(KEY_NAME, botLevel('OFF', 13));
    expect(mode.mode()).toBe('OFF');
    // 만료는 없는 값과 같다
    settings.apply(KEY_NAME, { ...botLevel('ENFORCE', 14), expiresAt: clock.now() + 1 });
    clock.advance(1);
    settings.sweep();
    expect(mode.mode()).toBe('SHADOW');
  });

  test('F-04-21-consume OFF 동안 소비한 후보는 중복 표시를 쓰지 않고, SHADOW로 바뀌면 같은 후보를 처리한다', async () => {
    const { BotLevel, app, memory } = await adapters();
    const clock = fakeClock({ now: AT_MS });
    const settings = new SettingsStore(clock);
    const mode = new BotLevel(settings);
    settings.apply(KEY_NAME, botLevel('OFF', 20));

    const MemoryDedupe = member<new (c: typeof clock) => { has(k: string): Promise<boolean>; mark(k: string): Promise<void> }>(memory, 'MemoryCandidateDedupe', 'memory-candidate-dedupe.ts');
    const Consume = member<
      new (o: {
        mode: { mode(): ReassessMode };
        dedupe: { has(k: string): Promise<boolean>; mark(k: string): Promise<void> };
        isolation: { isolate(i: unknown): Promise<string> };
        verdicts: { record(v: unknown): void };
        signals: { candidate(...a: unknown[]): void; isolation(...a: unknown[]): void };
        clock: typeof clock;
      }) => { run(c: unknown): Promise<void> }
    >(app, 'ConsumeTrustCandidate', 'consume-trust-candidate.ts');

    const dedupe = new MemoryDedupe(clock);
    const isolationCalls: unknown[] = [];
    const verdicts: unknown[] = [];
    const signals: string[] = [];
    const uc = new Consume({
      mode,
      dedupe,
      isolation: { isolate: async (i) => (isolationCalls.push(i), 'ISOLATED') },
      verdicts: { record: (v) => void verdicts.push(v) },
      signals: {
        candidate: (pattern, m, result) => void signals.push(`candidate:${String(pattern)}:${String(m)}:${String(result)}`),
        isolation: (m, result) => void signals.push(`isolation:${String(m)}:${String(result)}`),
      },
      clock,
    });
    const c = candidate({ eventKey: KEY(2101) });

    await uc.run(c);
    // OFF는 효과도 표시도 남기지 않는다
    expect(verdicts).toEqual([]);
    expect(isolationCalls).toEqual([]);
    expect(await dedupe.has(c.eventKey)).toBe(false);
    expect(signals).toEqual(['candidate:DEVICE_SHARE:OFF:off']);

    // 같은 후보를 다시 보내도 OFF 동안은 다시 off로 센다
    await uc.run(c);
    expect(signals.filter((s) => s.endsWith(':off'))).toHaveLength(2);

    // 다음 후보부터 새 모드다
    settings.apply(KEY_NAME, botLevel('SHADOW', 21));
    await uc.run(c);
    expect(verdicts).toHaveLength(1);
    expect(verdicts[0]).toMatchObject({ category: 'CHALLENGED', action: 'NONE', shadow: true, eventKey: c.eventKey });
    expect(await dedupe.has(c.eventKey)).toBe(true);
  });
});
