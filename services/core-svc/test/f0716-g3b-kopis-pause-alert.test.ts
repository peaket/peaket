// 명령 9로 공연예술통합전산망 1일 전송을 멈춘 채 6일 [가정]을 넘기면 SEV2 경보 한 줄(F-07-16-g3b R-T16 ⑲·⑳,
// 계획 docs/review/plans/F-07-16-g3b.md §4, ADR-0448 결정 B1~B6, ADR-0445 결정 3·4·5, docs/features/transfer-refund.md §2.4 '오래 멈춤 경보').
// 정본 값(단언은 여기서 적는다. 코드 상수를 가져오지 않는다):
// - 6일 = 6 * 86_400_000ms. 다시 보는 범위 7일 [가정](ADR-0433 결정 5)보다 하루 짧다(ADR-0448 B2)
// - 멈춤 설정의 판 번호 = occurredAt(KST). 시작 값 2026-12-02T00:30+09:00은 UTC 날짜와 KST 날짜가 다르다(첫 빠질 날짜가 KST인지 가른다)
// - 경보 로그 종류 kopis-report-paused-too-long, severity SEV2, 싣는 것(settingVersion·commandId·pausedHours·firstLostDate)만 있고 계정·운영자 신원은 없다(ADR-0448 B3)
// - 같은 판 번호에는 한 프로세스에서 한 줄, 새 판 번호(명령 9를 다시 냄)는 그 판에서 시계를 다시 잰다(ADR-0448 B4)
// - 멈춤 여부를 모르면(첫 읽기 한도 넘김) 보내고 경보하지 않는다. 판 번호를 주지 않는 옛 구현도 경보하지 않는다(ADR-0448 B5)
// 가짜 경계: 멈춤 포트(KopisPause) 옛 구현 대역 하나뿐이다. 진짜 SettingsStore·SettingsKopisPause·KopisDailyReporter와
// test/kopis-doubles.ts의 기존 경계 대역(전산망·공연 항목·CS 처리함·온세일 일정·로그)을 쓴다.
// 시간: 리포터·설정 저장소 시각은 같은 주입 fakeClock으로만 옮기고, 첫 읽기 한도만 가짜 타이머(setTimeout·clearTimeout)로 민다. 고정 대기 없음.
import { fakeClock, SettingsStore, type SettingChanged } from '@peaket/platform';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { KopisDailyReporter, SettingsKopisPause, type KopisPause, type KopisRunResult } from '../src/modules/kopis/index.js';
import { EVENT_A, harness, kst, RecordingLog, totals, type KopisHarness } from './kopis-doubles.js';

/** ADR-0445 결정 1 */
const PAUSE_KEY = 'PLATFORM:FEATURE_FLAG:kopis-report';
const DAY_MS = 86_400_000;
/** 6일 [가정]: docs/features/transfer-refund.md §2.4 '오래 멈춤 경보' */
const SIX_DAYS_MS = 6 * DAY_MS;
/** ADR-0445 결정 5의 첫 읽기 한도 30초 [가정] */
const FIRST_READ_LIMIT_MS = 30_000;
/** 멈춤을 낸 KST 시각. UTC로는 2026-12-01T15:30Z라 UTC 날짜(12-01)와 KST 날짜(12-02)가 다르다 */
const PAUSE_AT = kst('2026-12-02T00:30');
/** 멈춤을 낸 명령 ID 둘(계획 §4 시작 값) */
const COMMAND_1 = '00000000-0000-4000-8000-00000000c001';
const COMMAND_2 = '00000000-0000-4000-8000-00000000c002';
/** 되돌리는 명령(명령 9가 아니다) */
const COMMAND_RESUME = '00000000-0000-4000-8000-00000000c0ff';

let eventSeq = 0;

/** control.settings 사건(asyncapi SettingChanged, ADR-0365 결정 13의 명령 9 꼴) */
function flagEvent(value: unknown, occurredAt: number, commandId: string, expiresAt: number | null = null): SettingChanged {
  eventSeq++;
  return {
    commandId,
    key: 'FEATURE_FLAG',
    scope: 'PLATFORM',
    value,
    expiresAt,
    actor: '00000000-0000-4000-8000-0000000000aa',
    occurredAt,
    eventKey: `00000000-0000-4000-8000-${String(eventSeq).padStart(12, '0')}`,
  };
}

interface PauseHarness {
  h: KopisHarness;
  settings: SettingsStore;
  pause: SettingsKopisPause;
  reporter: KopisDailyReporter;
  /** 시계를 그 시각으로 옮기고 한 번 돈다 */
  runAtMs(ms: number): Promise<KopisRunResult>;
}

/** 진짜 설정 저장소·멈춤 어댑터·리포터를 시계 하나로 묶는다. 나머지는 test/kopis-doubles.ts 하네스 그대로 */
function pausedReporter(o: { now?: number; firstRead?: Promise<void> } = {}): PauseHarness {
  const h = harness(o.now === undefined ? {} : { now: o.now });
  const settings = new SettingsStore(h.clock);
  const pause = new SettingsKopisPause({ log: h.log });
  pause.attach({ settings, firstRead: o.firstRead ?? Promise.resolve() });
  const reporter = new KopisDailyReporter({ ...h.deps, pause });
  return {
    h,
    settings,
    pause,
    reporter,
    runAtMs(ms) {
      h.clock.advance(ms - h.clock.now());
      return reporter.run();
    },
  };
}

/** 첫 읽기 한도가 지나도록 가짜 타이머를 민다. 한도 타이머가 걸리도록 한 마이크로태스크를 먼저 돌린다 */
async function afterFirstReadLimit(): Promise<void> {
  await vi.advanceTimersByTimeAsync(0);
  await vi.advanceTimersByTimeAsync(FIRST_READ_LIMIT_MS);
}

afterEach(() => {
  vi.useRealTimers();
});

// ---------------------------------------------------------------------------

describe('F-07-16-g3b R-T16 ⑲ 멈춤 판정의 근거와 6일 경보', () => {
  test('F-07-16-g3b R-T16 ⑲ ⓪ SettingsKopisPause.verdict()는 {enabled:false} 판의 판 번호·명령 ID를 주고 {enabled:true}·값 없음은 paused:false다', async () => {
    const clock = fakeClock({ now: kst('2026-12-02T10:00') });
    const settings = new SettingsStore(clock);
    const pause = new SettingsKopisPause({ log: new RecordingLog() });
    pause.attach({ settings, firstRead: Promise.resolve() });

    // 값 없음: 멈춤이 아니고 근거도 없다
    expect(await pause.verdict!()).toEqual({ paused: false });

    // {enabled:true}: 멈춤이 아니다
    settings.apply(PAUSE_KEY, flagEvent({ enabled: true }, PAUSE_AT - 60_000, COMMAND_RESUME));
    expect(await pause.verdict!()).toEqual({ paused: false });
    expect(await pause.paused()).toBe(false);

    // {enabled:false}: 멈춤이고 그 판의 판 번호(occurredAt)·명령 ID를 싣는다
    settings.apply(PAUSE_KEY, flagEvent({ enabled: false }, PAUSE_AT, COMMAND_1));
    expect(await pause.verdict!()).toEqual({ paused: true, version: PAUSE_AT, commandId: COMMAND_1 });
    // paused()는 같은 판정을 boolean으로 준다(위임)
    expect(await pause.paused()).toBe(true);
  });

  test('F-07-16-g3b R-T16 ⑲ ① 멈춘 지 6일 −1ms에는 경보가 없고 6일 정각에는 SEV2 한 줄이 판 번호·명령 ID·144시간·첫 빠질 날짜와 함께 난다', async () => {
    const p = pausedReporter({ now: PAUSE_AT });
    p.settings.apply(PAUSE_KEY, flagEvent({ enabled: false }, PAUSE_AT, COMMAND_1));

    // 6일 −1ms: 아직 경보가 아니다(경계 −1ms는 내지 않는다)
    expect(await p.runAtMs(PAUSE_AT + SIX_DAYS_MS - 1)).toEqual({ deferred: true, paused: true, sent: 0, failed: 0 });
    expect(p.h.gateway.sent).toEqual([]);
    expect(p.h.log.of('kopis-report-paused-too-long')).toEqual([]);
    expect(p.h.log.of('kopis-report-paused').map((l) => l.level)).toEqual(['info']);

    // 6일 정각: SEV2 경보 정확히 한 줄. 싣는 칸은 판 번호·명령 ID·멈춘 시간·가장 먼저 빠질 날짜뿐이다(계정·운영자 신원 없음)
    expect(await p.runAtMs(PAUSE_AT + SIX_DAYS_MS)).toEqual({ deferred: true, paused: true, sent: 0, failed: 0 });
    const alerts = p.h.log.of('kopis-report-paused-too-long');
    expect(alerts).toHaveLength(1);
    expect(alerts[0]!.level).toBe('error');
    // 첫 빠질 날짜는 occurredAt의 KST 날짜다(UTC로 자르면 12-01이 된다)
    expect(alerts[0]!.obj).toEqual({
      kind: 'kopis-report-paused-too-long',
      severity: 'SEV2',
      settingVersion: PAUSE_AT,
      commandId: COMMAND_1,
      pausedHours: 144,
      firstLostDate: '2026-12-02',
    });
    expect(p.h.gateway.sent).toEqual([]);
  });

  test('F-07-16-g3b R-T16 ⑲ ② 같은 판 번호로 다시 돌아도 경보는 한 줄 그대로이고 7일째에도 늘지 않는다', async () => {
    const p = pausedReporter({ now: PAUSE_AT });
    p.settings.apply(PAUSE_KEY, flagEvent({ enabled: false }, PAUSE_AT, COMMAND_1));

    await p.runAtMs(PAUSE_AT + SIX_DAYS_MS);
    expect(p.h.log.of('kopis-report-paused-too-long')).toHaveLength(1);

    // 6일 +1ms와 7일째에도 같은 판 번호라 다시 내지 않는다
    expect(await p.runAtMs(PAUSE_AT + SIX_DAYS_MS + 1)).toEqual({ deferred: true, paused: true, sent: 0, failed: 0 });
    expect(p.h.log.of('kopis-report-paused-too-long')).toHaveLength(1);
    expect(await p.runAtMs(PAUSE_AT + 7 * DAY_MS)).toEqual({ deferred: true, paused: true, sent: 0, failed: 0 });
    expect(p.h.log.of('kopis-report-paused-too-long')).toHaveLength(1);
    expect(p.h.log.of('kopis-report-paused')).toHaveLength(1);
    expect(p.h.gateway.sent).toEqual([]);
  });
});

describe('F-07-16-g3b R-T16 ⑳ 다시 낸 명령·되돌림·모르는 때·옛 구현', () => {
  test('F-07-16-g3b R-T16 ⑳ ① 명령 9를 다시 내면 새 판 번호에서 시계를 다시 재 6일 전에는 없고 6일에는 한 줄 더 난다', async () => {
    const p = pausedReporter({ now: PAUSE_AT });
    p.settings.apply(PAUSE_KEY, flagEvent({ enabled: false }, PAUSE_AT, COMMAND_1));
    await p.runAtMs(PAUSE_AT + SIX_DAYS_MS);
    expect(p.h.log.of('kopis-report-paused-too-long')).toHaveLength(1);

    // 같은 {enabled:false}지만 새 occurredAt·새 명령 ID = 새 멈춤(ADR-0448 B4)
    const REISSUE_AT = kst('2026-12-08T00:40');
    p.settings.apply(PAUSE_KEY, flagEvent({ enabled: false }, REISSUE_AT, COMMAND_2));

    // 새 판 +6일 −1ms: 그 판에서 아직 6일이 아니다
    expect(await p.runAtMs(REISSUE_AT + SIX_DAYS_MS - 1)).toEqual({ deferred: true, paused: true, sent: 0, failed: 0 });
    expect(p.h.log.of('kopis-report-paused-too-long')).toHaveLength(1);

    // 새 판 +6일: 한 줄 더. 둘째 줄은 새 판의 값이다
    expect(await p.runAtMs(REISSUE_AT + SIX_DAYS_MS)).toEqual({ deferred: true, paused: true, sent: 0, failed: 0 });
    const alerts = p.h.log.of('kopis-report-paused-too-long');
    expect(alerts).toHaveLength(2);
    expect(alerts[1]!.obj).toEqual({
      kind: 'kopis-report-paused-too-long',
      severity: 'SEV2',
      settingVersion: REISSUE_AT,
      commandId: COMMAND_2,
      pausedHours: 144,
      firstLostDate: '2026-12-08',
    });
    expect(p.h.gateway.sent).toEqual([]);
  });

  test('F-07-16-g3b R-T16 ⑳ ② {enabled:true}로 되돌리면 경보 없이 kopis-report-resumed 한 줄이고 그 뒤 오래 지나도 경보가 없다', async () => {
    const p = pausedReporter({ now: PAUSE_AT });
    p.settings.apply(PAUSE_KEY, flagEvent({ enabled: false }, PAUSE_AT, COMMAND_1));
    await p.runAtMs(PAUSE_AT + SIX_DAYS_MS);
    expect(p.h.log.of('kopis-report-paused-too-long')).toHaveLength(1);

    // 되돌림: 멈춤이 아니므로 경보가 없고, 재개 정보 로그 한 줄이다
    const RESUME_AT = kst('2026-12-08T01:30');
    p.settings.apply(PAUSE_KEY, flagEvent({ enabled: true }, RESUME_AT, COMMAND_RESUME));
    expect(await p.runAtMs(RESUME_AT)).toEqual({ deferred: true, sent: 0, failed: 0 });
    expect(p.h.log.of('kopis-report-paused-too-long')).toHaveLength(1);
    expect(p.h.log.of('kopis-report-resumed').map((l) => l.level)).toEqual(['info']);

    // 그 뒤 400일이 지나도 경보는 한 줄 그대로다(멈춤이 아니면 세지 않는다)
    await p.runAtMs(RESUME_AT + 400 * DAY_MS);
    expect(p.h.log.of('kopis-report-paused-too-long')).toHaveLength(1);
    expect(p.h.log.of('kopis-report-resumed')).toHaveLength(1);
    expect(p.h.gateway.sent).toEqual([]);
  });

  test('F-07-16-g3b R-T16 ⑳ ③ 첫 읽기 한도가 지나 멈춤 여부를 모르면({enabled:false}가 저장되어 있어도) 보내고 6일이 지나도 경보가 없다', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const now = kst('2026-12-08T10:00');
    // 저장소에는 10일 전 {enabled:false}가 있지만 첫 읽기는 끝나지 않는다(모름)
    const p = pausedReporter({ now, firstRead: new Promise<void>(() => {}) });
    p.settings.apply(PAUSE_KEY, flagEvent({ enabled: false }, kst('2026-11-28T00:30'), COMMAND_1));
    await p.h.ledger.reconcile('2026-12-07', [totals(EVENT_A)]);

    const run = p.reporter.run();
    await afterFirstReadLimit();
    expect(await run).toEqual({ sent: 1, failed: 0 });
    expect(p.h.gateway.sent).toHaveLength(1);
    expect(p.h.log.of('kopis-report-pause-unknown').map((l) => l.level)).toEqual(['warn']);
    expect(p.h.log.of('kopis-report-paused-too-long')).toEqual([]);

    // 6일이 지나도 여전히 모르므로 보내는 쪽이고 경보는 없다
    p.h.clock.advance(SIX_DAYS_MS);
    const later = p.reporter.run();
    await afterFirstReadLimit();
    expect(await later).toEqual({ deferred: true, sent: 0, failed: 0 });
    expect(p.h.log.of('kopis-report-pause-unknown')).toHaveLength(2);
    expect(p.h.log.of('kopis-report-paused-too-long')).toEqual([]);
  });

  test('F-07-16-g3b R-T16 ⑳ ④ 판 번호를 주지 않는 멈춤 구현(verdict 없음)은 멈춘 실행으로 끝나되 6일 경보를 세지 않는다', async () => {
    /** 옛 구현: paused()만 있다(계획 §3.1의 선택 메서드가 없을 때) */
    class LegacyPause implements KopisPause {
      calls = 0;
      async paused(): Promise<boolean> {
        this.calls++;
        return true;
      }
    }

    const h = harness({ now: PAUSE_AT });
    const pause = new LegacyPause();
    const reporter = new KopisDailyReporter({ ...h.deps, pause });

    // 6일이 지나도 근거(판 번호)가 없으니 세지 않는다(경보하지 않는 쪽으로 실패)
    h.clock.advance(SIX_DAYS_MS);
    expect(await reporter.run()).toEqual({ deferred: true, paused: true, sent: 0, failed: 0 });
    expect(h.gateway.sent).toEqual([]);
    expect(h.log.of('kopis-report-paused').map((l) => l.level)).toEqual(['info']);
    expect(h.log.of('kopis-report-paused-too-long')).toEqual([]);

    h.clock.advance(10 * DAY_MS);
    expect(await reporter.run()).toEqual({ deferred: true, paused: true, sent: 0, failed: 0 });
    expect(h.log.of('kopis-report-paused-too-long')).toEqual([]);
    expect(pause.calls).toBe(2);
  });
});
