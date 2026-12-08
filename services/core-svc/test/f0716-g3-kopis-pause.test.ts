// 명령 9로 공연예술통합전산망 1일 전송 멈추기(F-07-16-g3 G-3-T1~T5·T8, 계획 docs/review/plans/F-07-16-g3.md §2 AC-G3-03~07·09·§3.2·§4,
// ADR-0445 결정 3·4·5, docs/features/control-tower.md §3 명령 9 '배경 작업 멈춤의 대상 이름').
// 정본 값(단언은 여기서 적는다. 코드 상수를 가져오지 않는다):
// - 멈춤 대상 메시지 키 PLATFORM:FEATURE_FLAG:kopis-report(ADR-0445 결정 1)
// - 값이 객체이고 enabled가 false일 때만 멈춘다. 없음·만료·지우는 표시·모양 틀림은 멈추지 않는다(결정 3)
// - 멈춤이면 그 실행은 원장 읽기·전송·하루 넘김 CS 처리함 올리기를 하지 않고 미룸으로 끝나며, 연속 실패 일수는 기록 상태로 다시 센다.
//   시작한 실행은 끝까지 간다. 다시 켜면 지난 7일을 다시 훑어 밀린 날을 보낸다. 멈춤 시작·재개는 정보 로그 한 줄씩(결정 4, 계획 §1의 7)
// - 첫 읽기를 30초 [가정]까지 기다리고, 넘으면 멈추지 않고 실행하며 경고 한 줄. 브로커 없음은 기다리지 않고 실행(결정 5)
// 가짜 경계: 멈춤 포트(KopisPause) 대역 하나와 test/kopis-doubles.ts의 기존 경계 대역(전산망·공연 항목·CS 처리함·온세일 일정·로그)뿐이다.
// 진짜 KopisDailyReporter·SettingsKopisPause·platform SettingsStore를 쓰고, 원장·전송 기록은 src 메모리 어댑터를 호출 수만 세는 포트 감싸기로 둔다.
// 시간: 리포터 시각은 주입한 fakeClock, 첫 읽기 한도는 가짜 타이머(setTimeout·clearTimeout만)로 민다. 고정 대기 없음.
// '아직 안 끝났다'는 setImmediate 한 바퀴(그 사이 마이크로태스크는 모두 돈다) 뒤의 상태로 본다.
import { fakeClock, SettingsStore, type Database, type SettingChanged } from '@peaket/platform';
import { drizzle } from 'drizzle-orm/node-postgres';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { coreMaintenanceTasks } from '../src/maintenance-tasks.js';
import {
  KOPIS_PAUSE_FIRST_READ_TIMEOUT_MS,
  KOPIS_PAUSE_FLAG_KEY,
  KopisDailyReporter,
  kopisPausedBy,
  MemoryReconciledLedger,
  SettingsKopisPause,
  type KopisAttempt,
  type KopisCatalogFacts,
  type KopisEventFacts,
  type KopisPause,
  type KopisReportRow,
  type KopisReportStore,
  type ReconciledLedger,
} from '../src/modules/kopis/index.js';
import { EVENT_A, EVENT_B, EVENT_C, harness, kst, RecordingLog, ScriptedGateway, totals, type KopisHarness } from './kopis-doubles.js';

/** ADR-0445 결정 1 */
const PAUSE_KEY = 'PLATFORM:FEATURE_FLAG:kopis-report';
/** ADR-0445 결정 5의 첫 읽기 한도 30초 [가정] */
const FIRST_READ_LIMIT_MS = 30_000;
const MIN = 60_000;

// ---------------------------------------------------------------------------
// 포트 경계의 짝 대역

/** 멈춤 포트 대역(계획 §3.2 KopisPause). value를 시험이 바꾼다. 부른 수를 센다 */
class SwitchPause implements KopisPause {
  calls = 0;
  constructor(public value: boolean) {}
  async paused(): Promise<boolean> {
    this.calls++;
    return this.value;
  }
}

/** 원장 포트 감싸기: 진짜 메모리 원장을 부르고 물은 날짜만 남긴다(통과 감시) */
class CountingLedger implements ReconciledLedger {
  readonly days: string[] = [];
  constructor(readonly inner: MemoryReconciledLedger) {}
  day(reportDate: string): ReturnType<ReconciledLedger['day']> {
    this.days.push(reportDate);
    return this.inner.day(reportDate);
  }
}

/** 공연 쪽 항목 포트 감싸기 */
class CountingCatalog implements KopisCatalogFacts {
  calls = 0;
  constructor(readonly inner: KopisCatalogFacts) {}
  facts(eventIds: readonly string[]): Promise<Map<string, KopisEventFacts>> {
    this.calls++;
    return this.inner.facts(eventIds);
  }
}

/** 전송 기록 포트 감싸기: 진짜 메모리 기록을 부르고 부른 메서드 이름을 차례대로 남긴다 */
class CountingStore implements KopisReportStore {
  readonly calls: string[] = [];
  constructor(readonly inner: KopisReportStore) {}
  rowsBetween(from: string, to: string): Promise<KopisReportRow[]> {
    this.calls.push('rowsBetween');
    return this.inner.rowsBetween(from, to);
  }
  recordAttempt(a: KopisAttempt): Promise<KopisReportRow> {
    this.calls.push('recordAttempt');
    return this.inner.recordAttempt(a);
  }
  markOverdue(reportDate: string, eventId: string, at: Date): Promise<void> {
    this.calls.push('markOverdue');
    return this.inner.markOverdue(reportDate, eventId, at);
  }
  markDeferred(reportDate: string, eventIds: readonly string[], since: Date): Promise<void> {
    this.calls.push('markDeferred');
    return this.inner.markDeferred(reportDate, eventIds, since);
  }
  unsentDatesThrough(through: string): Promise<string[]> {
    this.calls.push('unsentDatesThrough');
    return this.inner.unsentDatesThrough(through);
  }
}

interface PausedHarness {
  h: KopisHarness;
  ledger: CountingLedger;
  catalog: CountingCatalog;
  store: CountingStore;
  reporter: KopisDailyReporter;
  runAt(local: string, signal?: AbortSignal): ReturnType<KopisDailyReporter['run']>;
}

/** 진짜 리포터에 멈춤 포트를 넘긴다. 나머지는 test/kopis-doubles.ts 하네스 그대로(원장·카탈로그·기록만 세는 감싸기) */
function paused(pause: KopisPause, o: { now?: number } = {}): PausedHarness {
  const h = harness(o);
  const ledger = new CountingLedger(h.ledger);
  const catalog = new CountingCatalog(h.catalog);
  const store = new CountingStore(h.store);
  const reporter = new KopisDailyReporter({ ...h.deps, ledger, catalog, store, pause });
  return {
    h,
    ledger,
    catalog,
    store,
    reporter,
    runAt(local, signal) {
      h.clock.advance(kst(local) - h.clock.now());
      return reporter.run(signal);
    },
  };
}

/** 실패 시도 한 줄을 미리 남긴다(그날 SENT가 아닌 기록) */
async function failedBefore(h: KopisHarness, reportDate: string, eventId: string, atLocal: string): Promise<void> {
  await h.store.recordAttempt({ reportDate, eventId, payloadHash: `seed-${reportDate}-${eventId.slice(-2)}`, at: new Date(kst(atLocal)), failure: 'UNAVAILABLE' });
}

/** control.settings 사건(asyncapi SettingChanged, ADR-0365 결정 13의 명령 9 꼴) */
function flagEvent(value: unknown, occurredAt: number, expiresAt: number | null = null): SettingChanged {
  return {
    commandId: `00000000-0000-4000-8000-${String(occurredAt).padStart(12, '0').slice(-12)}`,
    key: 'FEATURE_FLAG',
    scope: 'PLATFORM',
    value,
    expiresAt,
    actor: '00000000-0000-4000-8000-0000000000aa',
    occurredAt,
    eventKey: `00000000-0000-4000-8000-${String(occurredAt + 7).padStart(12, '0').slice(-12)}`,
  };
}

const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

type State<T> = { settled: false } | { settled: true; value: T } | { settled: 'rejected'; error: unknown };

/** 한 바퀴 뒤 약속이 끝났는가. 끝났으면 값(거부면 오류)을 함께 준다 */
async function stateOf<T>(p: Promise<T>): Promise<State<T>> {
  let out: State<T> = { settled: false };
  void p.then(
    (value) => (out = { settled: true, value }),
    (error: unknown) => (out = { settled: 'rejected', error }),
  );
  await flush();
  return out;
}

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
}

afterEach(() => {
  vi.useRealTimers();
});

// ---------------------------------------------------------------------------

describe('F-07-16-g3 G-3-T1 멈춤 판정은 {enabled:false} 객체만 참이다(ADR-0445 결정 1·3, AC-G3-03)', () => {
  test('F-07-16-g3 G-3-T1 ⓪ 멈춤 대상 메시지 키는 PLATFORM:FEATURE_FLAG:kopis-report다', () => {
    expect(KOPIS_PAUSE_FLAG_KEY).toBe(PAUSE_KEY);
  });

  test('F-07-16-g3 G-3-T1 ①②③ 값 없음은 거짓, {enabled:true}는 거짓, {enabled:false}는 참이다', () => {
    expect(kopisPausedBy(undefined)).toBe(false);
    expect(kopisPausedBy({ value: { enabled: true } })).toBe(false);
    expect(kopisPausedBy({ value: { enabled: false } })).toBe(true);
  });

  test('F-07-16-g3 G-3-T1 ④ 모양이 틀린 값(null·배열·빈 객체·글 "false"·0·객체 아님)은 멈추지 않는다', () => {
    for (const [label, value] of [
      ['null', null],
      ['배열', [{ enabled: false }]],
      ['빈 객체', {}],
      ['글 "false"', { enabled: 'false' }],
      ['수 0', { enabled: 0 }],
      ['null enabled', { enabled: null }],
      ['글', 'false'],
      ['불리언', false],
    ] as const) {
      expect(kopisPausedBy({ value }), label).toBe(false);
    }
  });

  test('F-07-16-g3 G-3-T1 ⑤ 진짜 설정 저장소에서 만료가 지난 {enabled:false}와 지우는 표시는 멈추지 않는다', () => {
    const clock = fakeClock({ now: kst('2026-12-02T10:00') });
    const settings = new SettingsStore(clock);

    // 만료 없는 멈춤은 참(대조군)
    settings.apply(PAUSE_KEY, flagEvent({ enabled: false }, clock.now() - 5 * MIN));
    expect(kopisPausedBy(settings.get(PAUSE_KEY))).toBe(true);
    // 지우는 표시(값 null)
    settings.apply(PAUSE_KEY, null);
    expect(kopisPausedBy(settings.get(PAUSE_KEY))).toBe(false);

    // 만료가 아직이면 참, 만료 시각이 지나면 거짓
    settings.apply(PAUSE_KEY, flagEvent({ enabled: false }, clock.now() - MIN, clock.now() + 3 * MIN));
    expect(kopisPausedBy(settings.get(PAUSE_KEY))).toBe(true);
    clock.advance(3 * MIN);
    expect(kopisPausedBy(settings.get(PAUSE_KEY))).toBe(false);

    // 이미 만료된 채로 들어온 값
    const other = new SettingsStore(clock);
    other.apply(PAUSE_KEY, flagEvent({ enabled: false }, clock.now() - 2 * MIN, clock.now() - 1));
    expect(kopisPausedBy(other.get(PAUSE_KEY))).toBe(false);
  });
});

describe('F-07-16-g3 G-3-T2 멈춤이면 한 실행 동안 원장·전송·CS·온세일 일정을 부르지 않는다(ADR-0445 결정 4, AC-G3-04·06)', () => {
  test('F-07-16-g3 G-3-T2 ① 멈춤 실행은 미룸·멈춤 결과이고 원장·카탈로그·전송·CS·온세일 일정 호출이 0이며 kopis-report-paused 정보 로그 한 줄이다', async () => {
    const pause = new SwitchPause(true);
    const p = paused(pause);
    // 보낼 것이 있는 날(D), 하루 넘김이고 시도 기록이 있는 날(재전송이면 온세일 일정을 읽고 CS 처리함에 올릴 날)
    await p.h.ledger.reconcile('2026-12-01', [totals(EVENT_A), totals(EVENT_B, { approvedAmount: 132_000 })]);
    await p.h.ledger.reconcile('2026-11-28', [totals(EVENT_C)]);
    await failedBefore(p.h, '2026-11-28', EVENT_C, '2026-11-29T10:00');

    const result = await p.runAt('2026-12-02T10:00');

    expect(result).toEqual({ deferred: true, paused: true, sent: 0, failed: 0 });
    expect(p.ledger.days).toEqual([]);
    expect(p.catalog.calls).toBe(0);
    expect(p.h.gateway.sent).toEqual([]);
    expect(p.h.cases.calls).toBe(0);
    expect(p.h.onsale.calls).toBe(0);
    // 기록은 미리 남긴 한 줄 그대로(새 시도·하루 넘김 표시 없음)
    expect((await p.h.store.rows()).map((r) => ({ reportDate: r.reportDate, eventId: r.eventId, status: r.status, attempts: r.attempts, overdueRaisedAt: r.overdueRaisedAt }))).toEqual([
      { reportDate: '2026-11-28', eventId: EVENT_C, status: 'RETRYING', attempts: 1, overdueRaisedAt: null },
    ]);
    expect(p.h.log.of('kopis-report-paused').map((l) => l.level)).toEqual(['info']);
  });

  test('F-07-16-g3 G-3-T2 ② 같은 멈춤 상태로 두 번 더 돌아도 멈춤 로그는 한 줄 그대로이고 재개 로그는 없다', async () => {
    const pause = new SwitchPause(true);
    const p = paused(pause);
    await p.h.ledger.reconcile('2026-12-01', [totals(EVENT_A)]);

    for (const at of ['2026-12-02T10:00', '2026-12-02T10:10', '2026-12-02T10:20']) {
      expect(await p.runAt(at), at).toEqual({ deferred: true, paused: true, sent: 0, failed: 0 });
    }
    expect(p.h.gateway.sent).toEqual([]);
    expect(p.ledger.days).toEqual([]);
    expect(p.h.log.of('kopis-report-paused')).toHaveLength(1);
    expect(p.h.log.of('kopis-report-resumed')).toEqual([]);
  });
});

describe('F-07-16-g3 G-3-T3 다시 켜면 밀린 날을 보내고, 시작한 실행은 끝까지 간다(ADR-0445 결정 4, AC-G3-05·06)', () => {
  test('F-07-16-g3 G-3-T3 ① 멈춤으로 하루 이상 보내지 않은 뒤 다시 켜면 다음 실행이 밀린 날을 오래된 날부터 보내고 kopis-report-resumed 한 줄이다', async () => {
    const pause = new SwitchPause(true);
    const p = paused(pause);
    for (const day of ['2026-11-29', '2026-11-30', '2026-12-01']) await p.h.ledger.reconcile(day, [totals(EVENT_A)]);

    // 멈춘 날(12-02): 아무것도 보내지 않는다
    expect(await p.runAt('2026-12-02T10:00')).toEqual({ deferred: true, paused: true, sent: 0, failed: 0 });
    expect(p.h.gateway.sent).toEqual([]);
    expect(await p.h.store.rows()).toEqual([]);

    // 다음 날 다시 켬: 지난 7일 안의 밀린 사흘을 오래된 날부터 보낸다(12-02는 대사가 아직이라 미룸)
    pause.value = false;
    expect(await p.runAt('2026-12-03T10:00')).toEqual({ deferred: true, sent: 3, failed: 0 });
    expect(p.h.gateway.keys()).toEqual([`2026-11-29/${EVENT_A}`, `2026-11-30/${EVENT_A}`, `2026-12-01/${EVENT_A}`]);
    expect((await p.h.store.rows()).map((r) => r.status)).toEqual(['SENT', 'SENT', 'SENT']);
    expect(p.h.log.of('kopis-report-paused').map((l) => l.level)).toEqual(['info']);
    expect(p.h.log.of('kopis-report-resumed').map((l) => l.level)).toEqual(['info']);

    // 켠 채로 한 번 더 돌아도 재개 로그는 늘지 않는다
    await p.runAt('2026-12-03T10:10');
    expect(p.h.log.of('kopis-report-resumed')).toHaveLength(1);
  });

  test('F-07-16-g3 G-3-T3 ② 실행 도중(첫 날 전송 뒤) 멈춤으로 바뀌어도 그 실행은 남은 날까지 보내고, 멈춤은 다음 실행부터다', async () => {
    const pause = new SwitchPause(false);
    const p = paused(pause);
    await p.h.ledger.reconcile('2026-11-30', [totals(EVENT_A)]);
    await p.h.ledger.reconcile('2026-12-01', [totals(EVENT_A, { approvedAmount: 132_000 })]);
    p.h.gateway.onSend = () => {
      pause.value = true;
    };

    expect(await p.runAt('2026-12-02T10:00')).toEqual({ sent: 2, failed: 0 });
    expect(p.h.gateway.keys()).toEqual([`2026-11-30/${EVENT_A}`, `2026-12-01/${EVENT_A}`]);
    // 멈춤 검사는 실행 시작에 한 번
    expect(pause.calls).toBe(1);
    expect(p.h.log.of('kopis-report-paused')).toEqual([]);
    // 멈춘 적 없는 첫 실행은 재개가 아니다(RV-04)
    expect(p.h.log.of('kopis-report-resumed')).toEqual([]);

    // 다음 깨어남은 멈춤
    expect(await p.runAt('2026-12-02T10:10')).toEqual({ deferred: true, paused: true, sent: 0, failed: 0 });
    expect(p.h.gateway.sent).toHaveLength(2);
    expect(p.h.log.of('kopis-report-paused')).toHaveLength(1);
  });
});

describe('F-07-16-g3 G-3-T4 멈춘 동안에도 연속 실패 일수를 기록 상태로 다시 센다(ADR-0445 결정 4, AC-G3-04)', () => {
  test('F-07-16-g3 G-3-T4 ① 하루 넘김인데 SENT가 아닌 날이 이어지면 멈춤 실행마다 kopis_report_failed_days를 다시 세고, 기록 읽기는 unsentDatesThrough뿐이다', async () => {
    const pause = new SwitchPause(true);
    const p = paused(pause);
    // 11-29·11-30은 실패 기록이 있고 원장도 대사가 끝났다(멈춤이 아니면 보내서 SENT가 된다)
    for (const day of ['2026-11-29', '2026-11-30']) {
      await p.h.ledger.reconcile(day, [totals(EVENT_A)]);
      await failedBefore(p.h, day, EVENT_A, `${day}T23:00`);
    }

    expect(await p.runAt('2026-12-02T10:00')).toEqual({ deferred: true, paused: true, sent: 0, failed: 0 });
    // 오늘 12-02의 하루 넘김 경계는 11-30까지: 11-30·11-29 이틀
    expect(await p.h.failedDays()).toBe(2);
    expect(p.store.calls).toEqual(['unsentDatesThrough']);
    expect(p.h.gateway.sent).toEqual([]);
    expect(p.h.cases.calls).toBe(0);

    // 멈춘 채로 그 앞날(11-28)에도 SENT가 아닌 기록이 생기면 다음 멈춤 실행이 사흘로 다시 센다
    await failedBefore(p.h, '2026-11-28', EVENT_B, '2026-11-28T23:00');
    expect(await p.runAt('2026-12-02T10:10')).toEqual({ deferred: true, paused: true, sent: 0, failed: 0 });
    expect(await p.h.failedDays()).toBe(3);
    expect(p.store.calls).toEqual(['unsentDatesThrough', 'unsentDatesThrough']);
    expect(p.h.cases.calls).toBe(0);
  });
});

describe('F-07-16-g3 G-3-T5 SettingsKopisPause는 첫 읽기를 한도까지 기다린 뒤 진짜 설정 저장소로 판정한다(ADR-0445 결정 5, AC-G3-07)', () => {
  test('F-07-16-g3 G-3-T5 ① 붙기 전에 물으면 기다리고, attach 뒤 첫 읽기가 풀리면 저장소 값대로 답한다', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const log = new RecordingLog();
    const settings = new SettingsStore(fakeClock({ now: kst('2026-12-02T10:00') }));
    const pause = new SettingsKopisPause({ log, firstReadTimeoutMs: 5_000 });

    const asked = pause.paused();
    expect(await stateOf(asked)).toEqual({ settled: false });
    const first = deferred();
    pause.attach({ settings, firstRead: first.promise });
    expect(await stateOf(asked)).toEqual({ settled: false });

    // 첫 읽기가 멈춤 값을 싣고 끝난다
    settings.apply(PAUSE_KEY, flagEvent({ enabled: false }, kst('2026-12-02T09:55')));
    first.resolve();
    expect(await asked).toBe(true);

    // 첫 읽기 뒤에는 기다리지 않고 지금 값으로 답한다
    settings.apply(PAUSE_KEY, flagEvent({ enabled: true }, kst('2026-12-02T09:58')));
    expect(await stateOf(pause.paused())).toEqual({ settled: true, value: false });
    settings.apply(PAUSE_KEY, flagEvent({ enabled: false }, kst('2026-12-02T09:59')));
    expect(await stateOf(pause.paused())).toEqual({ settled: true, value: true });

    // 첫 읽기가 한도 안에 끝났으면 한도 시각이 지나도 '첫 읽기 시간 넘김' 경고가 나지 않는다(타이머를 지운다, RV-01)
    await vi.advanceTimersByTimeAsync(3 * 5_000);
    expect(log.of('kopis-report-pause-unknown')).toEqual([]);
    expect(await stateOf(pause.paused())).toEqual({ settled: true, value: true });
  });

  test('F-07-16-g3 G-3-T5 ② 첫 읽기가 한도 안에 끝나지 않으면 멈추지 않고(false) kopis-report-pause-unknown 경고 한 줄이다(기본 한도 30초)', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    expect(KOPIS_PAUSE_FIRST_READ_TIMEOUT_MS).toBe(FIRST_READ_LIMIT_MS);
    const log = new RecordingLog();
    const settings = new SettingsStore(fakeClock({ now: kst('2026-12-02T10:00') }));
    // 일부만 읽힌 멈춤 값이 있어도 첫 읽기가 끝나지 않았으면 멈춤으로 보지 않는다
    settings.apply(PAUSE_KEY, flagEvent({ enabled: false }, kst('2026-12-02T09:55')));
    const pause = new SettingsKopisPause({ log });
    const first = deferred();
    pause.attach({ settings, firstRead: first.promise });

    const asked = pause.paused();
    await vi.advanceTimersByTimeAsync(FIRST_READ_LIMIT_MS - 1);
    expect(await stateOf(asked)).toEqual({ settled: false });
    expect(log.of('kopis-report-pause-unknown')).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(await asked).toBe(false);
    expect(log.of('kopis-report-pause-unknown').map((l) => l.level)).toEqual(['warn']);

    // 한도를 넘긴 뒤 첫 읽기가 늦게 끝나면, 다음 물음은 기다리지 않고 저장소 값대로 답한다(넘김을 굳히지 않는다, RV-02)
    first.resolve();
    expect(await stateOf(pause.paused())).toEqual({ settled: true, value: true });
    expect(log.of('kopis-report-pause-unknown')).toHaveLength(1);
  });

  test('F-07-16-g3 G-3-T5 ②-2 설정 읽기가 끝내 붙지 않아도 한도 뒤 false와 경고 한 줄이다', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const log = new RecordingLog();
    const pause = new SettingsKopisPause({ log, firstReadTimeoutMs: 2_000 });

    const asked = pause.paused();
    await vi.advanceTimersByTimeAsync(1_999);
    expect(await stateOf(asked)).toEqual({ settled: false });
    await vi.advanceTimersByTimeAsync(1);
    expect(await asked).toBe(false);
    expect(log.of('kopis-report-pause-unknown').map((l) => l.level)).toEqual(['warn']);

    // 한도를 넘긴 뒤 설정 읽기가 늦게 붙고 첫 읽기를 마쳤으면, 다음 물음은 저장소 값대로 답한다(RV-02)
    const settings = new SettingsStore(fakeClock({ now: kst('2026-12-02T10:00') }));
    settings.apply(PAUSE_KEY, flagEvent({ enabled: false }, kst('2026-12-02T09:55')));
    pause.attach({ settings, firstRead: Promise.resolve() });
    expect(await stateOf(pause.paused())).toEqual({ settled: true, value: true });
    expect(log.of('kopis-report-pause-unknown')).toHaveLength(1);
  });

  test('F-07-16-g3 G-3-T5 ③ attach(null)(브로커 없음)이면 기다리지 않고 false이며 경고가 없다', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const log = new RecordingLog();
    const pause = new SettingsKopisPause({ log, firstReadTimeoutMs: 5_000 });
    pause.attach(null);
    expect(await stateOf(pause.paused())).toEqual({ settled: true, value: false });
    expect(log.of('kopis-report-pause-unknown')).toEqual([]);
  });

  test('F-07-16-g3 G-3-T5 ③-2 attach 전에 기다리던 물음은 attach(null)이 오면 시계를 밀지 않아도 바로 false로 풀리고 경고가 없다(RV-03)', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const log = new RecordingLog();
    const pause = new SettingsKopisPause({ log, firstReadTimeoutMs: 5_000 });

    // 정비 실행기가 relay 조립(attach)보다 먼저 깨어나 묻는 차례(계획 §0 'relay 조립 차례')
    const asked = pause.paused();
    expect(await stateOf(asked)).toEqual({ settled: false });
    pause.attach(null);
    expect(await stateOf(asked)).toEqual({ settled: true, value: false });
    expect(log.of('kopis-report-pause-unknown')).toEqual([]);
    // 한도 시각이 지나도 경고가 늦게 나지 않는다
    await vi.advanceTimersByTimeAsync(2 * 5_000);
    expect(log.of('kopis-report-pause-unknown')).toEqual([]);
  });

  test('F-07-16-g3 G-3-T5 ④ 첫 읽기를 기다리는 중 종료 신호가 오면 리포터는 원장·전송을 부르지 않고 바로 끝난다', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const log = new RecordingLog();
    const settings = new SettingsStore(fakeClock({ now: kst('2026-12-02T10:00') }));
    const pause = new SettingsKopisPause({ log, firstReadTimeoutMs: 5_000 });
    pause.attach({ settings, firstRead: new Promise<void>(() => {}) });
    const p = paused(pause);
    await p.h.ledger.reconcile('2026-12-01', [totals(EVENT_A)]);

    const abort = new AbortController();
    const run = p.runAt('2026-12-02T10:00', abort.signal);
    expect(await stateOf(run)).toEqual({ settled: false });
    abort.abort();
    // 타이머를 밀지 않아도 끝난다
    const state = await stateOf(run);
    expect(state.settled).toBe(true);
    expect(await run).toMatchObject({ sent: 0 });
    expect(p.ledger.days).toEqual([]);
    expect(p.h.gateway.sent).toEqual([]);
    expect(await p.h.store.rows()).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// G-3-T8: relay 조립(coreMaintenanceTasks)이 멈춤 포트를 kopis-report 일에 넘긴다.
// DB 어댑터(Drizzle 기록·공연 항목)는 진짜를 쓰고, 그 아래 pg 연결만 빈 행을 주며 문장을 남기는 대역이다(정비 일을 DB 없이 한 번 돌린다).

interface RecordingPool {
  readonly texts: string[];
  query(q: string | { text: string }, params?: unknown[]): Promise<{ rows: unknown[]; fields: unknown[]; rowCount: number }>;
}

function emptyDatabase(): { database: Database; texts: string[] } {
  const texts: string[] = [];
  const pool: RecordingPool = {
    texts,
    async query(q) {
      texts.push(typeof q === 'string' ? q : q.text);
      return { rows: [], fields: [], rowCount: 0 };
    },
  };
  // type-escape: pg Pool 전체를 흉내 내지 않고 Drizzle이 쓰는 query 하나만 준다(빈 행). 조립 시험 test/kopis-assembly.test.ts와 같은 경계 F-07-16-g3
  const db = drizzle({ client: pool as unknown as Database['pool'] });
  // type-escape: 같은 까닭. 트랜잭션·닫기는 이 시험에서 부르지 않는다 F-07-16-g3
  const database = { db, pool, transaction: async () => undefined, close: async () => undefined } as unknown as Database;
  return { database, texts };
}

describe('F-07-16-g3 G-3-T8 relay 조립의 kopis 연결이 멈춤 포트를 kopis-report 일에 넘긴다(ADR-0433 결정 2, AC-G3-09)', () => {
  const ENV = { PEAKET_ENV: 'local', PEAKET_LOG_LEVEL: 'error' } as const;

  test('F-07-16-g3 G-3-T8 ① kopis: { ledger, gateway, pause(늘 멈춤) }이면 kopis-report 일을 돌려도 원장·전송이 불리지 않고 결과가 멈춤이다', async () => {
    const { database, texts } = emptyDatabase();
    const ledger = new CountingLedger(new MemoryReconciledLedger());
    const gateway = new ScriptedGateway();
    const pause = new SwitchPause(true);
    const { tasks } = coreMaintenanceTasks(database, fakeClock({ now: kst('2026-12-02T10:00') }), ENV, { kopis: { ledger, gateway, pause } });
    const task = tasks.find((t) => t.name === 'kopis-report');
    expect(task?.when).toBe('daily');

    const result = await task!.run(new AbortController().signal);

    expect(result).toEqual({ deferred: true, paused: true, sent: 0, failed: 0 });
    expect(pause.calls).toBe(1);
    expect(ledger.days).toEqual([]);
    expect(gateway.sent).toEqual([]);
    // DB에는 연속 실패 일수를 다시 세는 kopis_report 읽기 한 문장뿐이다
    expect(texts).toHaveLength(1);
    expect(texts[0]).toContain('"kopis_report"');
  });

  test('F-07-16-g3 G-3-T8 ② pause를 넘기지 않으면 지금처럼 지난 7일 원장을 읽는다(대조군)', async () => {
    const { database } = emptyDatabase();
    const ledger = new CountingLedger(new MemoryReconciledLedger());
    const gateway = new ScriptedGateway();
    const { tasks } = coreMaintenanceTasks(database, fakeClock({ now: kst('2026-12-02T10:00') }), ENV, { kopis: { ledger, gateway } });

    const result = await tasks.find((t) => t.name === 'kopis-report')!.run(new AbortController().signal);

    // 대사가 끝난 날이 없어 보내지 않고 미룸이지만, 멈춤은 아니다
    expect(result).toEqual({ deferred: true, sent: 0, failed: 0 });
    expect(ledger.days).toEqual(['2026-11-25', '2026-11-26', '2026-11-27', '2026-11-28', '2026-11-29', '2026-11-30', '2026-12-01']);
  });
});
