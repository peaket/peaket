// trust-svc 후보 소비 유스케이스(F-04-21-consume, OPS-250, 계획 §3.4·§6.1).
// 그림자 모드의 판정 모양, 적용 모드의 action/shadow 갈래, eventKey 10분 중복, R1/R2 패턴 전달, PII 없는 로그를 본다.
// 경계 가짜는 MemoryCandidateDedupe·WaitingIsolation 대역·판정 기록기뿐이고, ConsumeTrustCandidate는 진짜를 쓴다.
import { fakeClock, PlatformMetrics, type Clock } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import {
  AT_MS,
  candidate,
  type IsolateResult,
  KEY,
  load,
  member,
  need,
  type ReassessCandidate,
  type ReassessMode,
  type ReassessPattern,
  type ReassessVerdict,
} from './reassess-support.js';

interface IsolateInput {
  readonly eventId: string;
  readonly pid: string;
  readonly eventKey: string;
  readonly pattern: ReassessPattern;
}

interface Dedupe {
  has(eventKey: string): Promise<boolean>;
  mark(eventKey: string): Promise<void>;
}

interface Isolation {
  isolate(i: IsolateInput): Promise<IsolateResult>;
}

type CandidateSignal = 'shadow' | 'duplicate' | 'off' | 'isolated' | 'not_waiting' | 'already_isolated' | 'cap_reached';

interface Signals {
  candidate(pattern: ReassessPattern, mode: ReassessMode, result: CandidateSignal): void;
  isolation(mode: ReassessMode, result: IsolateResult): void;
}

interface LogLine {
  level: 'info' | 'warn';
  fields: Record<string, unknown>;
  message: string;
}

interface Logger {
  info(fields: Record<string, unknown>, message: string): void;
  warn(fields: Record<string, unknown>, message: string): void;
}

interface UseCase {
  run(c: ReassessCandidate): Promise<void>;
}

type UseCaseCtor = new (o: {
  mode: { mode(): ReassessMode };
  dedupe: Dedupe;
  isolation: Isolation;
  verdicts: { record(v: ReassessVerdict): void };
  signals: Signals;
  clock: Clock;
  logger?: Logger;
}) => UseCase;

/** 결과를 차례로 돌려주고 실패를 한 번 심을 수 있는 격리 대역. 부른 입력을 그대로 남긴다 */
class FakeIsolation implements Isolation {
  readonly calls: IsolateInput[] = [];
  readonly results: IsolateResult[] = [];
  failOnce: Error | undefined;

  async isolate(i: IsolateInput): Promise<IsolateResult> {
    this.calls.push(i);
    const fail = this.failOnce;
    this.failOnce = undefined;
    if (fail) throw fail;
    return this.results.shift() ?? 'ISOLATED';
  }
}

function recordingSignals(): Signals & { seen: string[] } {
  const seen: string[] = [];
  return {
    seen,
    candidate: (pattern, mode, result) => seen.push(`candidate:${pattern}:${mode}:${result}`),
    isolation: (mode, result) => seen.push(`isolation:${mode}:${result}`),
  };
}

function recordingLogger(): Logger & { lines: LogLine[] } {
  const lines: LogLine[] = [];
  return {
    lines,
    info: (fields, message) => void lines.push({ level: 'info', fields, message }),
    warn: (fields, message) => void lines.push({ level: 'warn', fields, message }),
  };
}

async function harness(o: { mode?: ReassessMode; result?: IsolateResult; logger?: Logger; signals?: Signals } = {}): Promise<{
  clock: Clock;
  dedupe: Dedupe;
  isolation: FakeIsolation;
  verdicts: { records: ReassessVerdict[]; record(v: ReassessVerdict): void };
  signals: Signals & { seen: string[] };
  uc: UseCase;
  setMode(m: ReassessMode): void;
}> {
  const ports = need(await load<Record<string, unknown>>('../src/modules/scoring/domain/reassess-ports.js'), 'reassess-ports 모듈');
  const app = need(await load<Record<string, unknown>>('../src/modules/scoring/application/consume-trust-candidate.js'), 'consume-trust-candidate 모듈');
  const memory = need(await load<Record<string, unknown>>('../src/modules/scoring/adapters/memory-candidate-dedupe.js'), 'memory-candidate-dedupe 모듈');
  expect(ports.REASSESS_WINDOW_MS).toBe(600_000);

  const clock = fakeClock({ now: AT_MS });
  const MemoryDedupe = member<new (c: Clock) => Dedupe>(memory, 'MemoryCandidateDedupe', 'memory-candidate-dedupe.ts');
  const Consume = member<UseCaseCtor>(app, 'ConsumeTrustCandidate', 'consume-trust-candidate.ts');
  const dedupe = new MemoryDedupe(clock);
  const isolation = new FakeIsolation();
  if (o.result) isolation.results.push(o.result);
  const records: ReassessVerdict[] = [];
  const verdicts = { records, record: (v: ReassessVerdict) => void records.push(v) };
  const recording = recordingSignals();
  const signals: Signals = {
    candidate: (pattern, m, result) => {
      recording.candidate(pattern, m, result);
      o.signals?.candidate(pattern, m, result);
    },
    isolation: (m, result) => {
      recording.isolation(m, result);
      o.signals?.isolation(m, result);
    },
  };
  let mode: ReassessMode = o.mode ?? 'SHADOW';
  const uc = new Consume({
    mode: { mode: () => mode },
    dedupe,
    isolation,
    verdicts,
    signals,
    clock,
    ...(o.logger ? { logger: o.logger } : {}),
  });
  return {
    clock,
    dedupe,
    isolation,
    verdicts,
    signals: recording,
    uc,
    setMode: (m: ReassessMode) => {
      mode = m;
    },
  };
}

describe('trust-svc 후보 소비(F-04-21-consume)', () => {
  test('ST-T5 Q-T44 [ASVS v5.0.0-2.4.1] 그림자 모드는 후보 6건·TrustVerdict 6건·격리 0건이다', async () => {
    const w = await harness({ mode: 'SHADOW' });
    const six = Array.from({ length: 6 }, (_, i) => candidate({ pid: `pid-shadow-${i}`, eventKey: KEY(300 + i) }));

    for (const c of six) await w.uc.run(c);

    expect(w.verdicts.records).toHaveLength(6);
    for (const [i, v] of w.verdicts.records.entries()) {
      const c = six[i]!;
      expect(v).toMatchObject({
        eventId: c.eventId,
        pid: c.pid,
        category: 'CHALLENGED',
        action: 'NONE',
        shadow: true,
        eventKey: c.eventKey,
      });
      expect(v.occurredAtMs).toBe(AT_MS);
    }
    // 그림자에서는 queue-svc를 부르지 않는다
    expect(w.isolation.calls).toEqual([]);
    // 처리한 후보는 모두 10분 기억에 남는다
    for (const c of six) expect(await w.dedupe.has(c.eventKey)).toBe(true);
    expect(w.signals.seen.filter((s) => s.startsWith('candidate:'))).toHaveLength(6);
    expect(w.signals.seen.every((s) => !s.startsWith('candidate:') || s.endsWith(':shadow'))).toBe(true);
    expect(w.signals.seen.filter((s) => s.startsWith('isolation:'))).toEqual([]);
  });

  test('ST-T5 [ASVS v5.0.0-16.3.3] 같은 후보 eventKey를 두 번 받아도 한 번만 처리한다', async () => {
    const w = await harness({ mode: 'SHADOW' });
    const c = candidate({ eventKey: KEY(401) });

    await w.uc.run(c);
    await w.uc.run(c);

    expect(w.verdicts.records).toHaveLength(1);
    expect(w.isolation.calls).toEqual([]);
    expect(await w.dedupe.has(c.eventKey)).toBe(true);
    expect(w.signals.seen).toContain('candidate:DEVICE_SHARE:SHADOW:duplicate');
  });

  test('ST-T6 Q-T44 [ASVS v5.0.0-2.4.1] 적용 모드의 격리·상한 도달은 action과 shadow로 갈린다', async () => {
    const cases: { result: IsolateResult; action: 'CHALLENGE' | 'NONE'; shadow: boolean }[] = [
      { result: 'ISOLATED', action: 'CHALLENGE', shadow: false },
      { result: 'NOT_WAITING', action: 'NONE', shadow: true },
      { result: 'ALREADY_ISOLATED', action: 'NONE', shadow: true },
      { result: 'CAP_REACHED', action: 'NONE', shadow: true },
    ];
    const w = await harness({ mode: 'ENFORCE' });

    for (const [i, c] of cases.entries()) {
      w.isolation.results.push(c.result);
      const candidateAt = candidate({ eventKey: KEY(500 + i) });
      await w.uc.run(candidateAt);
      expect(w.verdicts.records.at(-1), c.result).toMatchObject({ category: 'CHALLENGED', action: c.action, shadow: c.shadow, eventKey: candidateAt.eventKey });
      expect(w.isolation.calls.at(-1)).toMatchObject({ eventId: candidateAt.eventId, pid: candidateAt.pid, eventKey: candidateAt.eventKey, pattern: candidateAt.pattern });
      // 결과마다 하나씩 센다(하나라도 격리 신호가 있음이 아니라 네 결과를 각각)
      expect(w.signals.seen).toContain(`isolation:ENFORCE:${c.result}`);
      expect(w.signals.seen).toContain(`candidate:${candidateAt.pattern}:ENFORCE:${c.result.toLowerCase()}`);
    }
    expect(w.isolation.calls).toHaveLength(4);
    // 적용 모드에서도 처리한 후보는 기억한다
    expect(w.signals.seen.filter((s) => s.startsWith('isolation:ENFORCE:'))).toHaveLength(4);
  });

  test('F-04-21-consume PromReassessSignals는 ENFORCE 네 결과를 계약 이름·소문자 라벨로 센다', async () => {
    const mod = need(await load<Record<string, unknown>>('../src/modules/scoring/adapters/prom-reassess-signals.js'), 'prom-reassess-signals 모듈');
    const Prom = member<new () => Signals & { register(r: unknown): void }>(mod, 'PromReassessSignals', 'prom-reassess-signals.ts');
    const registry = new PlatformMetrics('trust-svc').registry;
    const signals = new Prom();
    signals.register(registry);
    const w = await harness({ mode: 'ENFORCE', signals });
    const cases: { result: IsolateResult; label: string }[] = [
      { result: 'ISOLATED', label: 'isolated' },
      { result: 'NOT_WAITING', label: 'not_waiting' },
      { result: 'ALREADY_ISOLATED', label: 'already_isolated' },
      { result: 'CAP_REACHED', label: 'cap_reached' },
    ];
    for (const [i, c] of cases.entries()) {
      w.isolation.results.push(c.result);
      await w.uc.run(candidate({ eventKey: KEY(550 + i) }));
    }
    const text = await registry.metrics();
    for (const c of cases) {
      expect(text).toContain(`trust_reassess_candidates_consumed_total{pattern="DEVICE_SHARE",mode="ENFORCE",result="${c.label}"} 1`);
      expect(text).toContain(`trust_reassess_isolations_total{mode="ENFORCE",result="${c.label}"} 1`);
    }
  });

  test('ST-T6 [ASVS v5.0.0-16.3.4] IsolateWaiting 실패는 후보를 버리지 않고 같은 묶음을 다시 쓴다', async () => {
    const w = await harness({ mode: 'ENFORCE' });
    const c = candidate({ eventKey: KEY(601) });
    w.isolation.failOnce = new Error('queue-svc down');

    await expect(w.uc.run(c)).rejects.toThrow('queue-svc down');
    // mark 전에 실패했으므로 다음 묶음에서 같은 후보를 다시 처리한다
    expect(await w.dedupe.has(c.eventKey)).toBe(false);
    expect(w.verdicts.records).toEqual([]);
    expect(w.isolation.calls).toHaveLength(1);

    w.isolation.results.push('ISOLATED');
    await w.uc.run(c);
    expect(w.isolation.calls).toHaveLength(2);
    expect(w.verdicts.records).toHaveLength(1);
    expect(w.verdicts.records[0]).toMatchObject({ action: 'CHALLENGE', shadow: false });
    expect(await w.dedupe.has(c.eventKey)).toBe(true);
  });

  test('F-04-21-consume R1·R2 패턴을 그대로 격리 요청에 넘긴다', async () => {
    const w = await harness({ mode: 'ENFORCE' });
    const r1 = candidate({ pattern: 'DEVICE_SHARE', eventKey: KEY(701) });
    const r2 = candidate({ pattern: 'BEHAVIOR_REPLAY', eventKey: KEY(702) });

    await w.uc.run(r1);
    await w.uc.run(r2);

    expect(w.isolation.calls.map((c) => c.pattern)).toEqual(['DEVICE_SHARE', 'BEHAVIOR_REPLAY']);
    // trust-svc는 사유 범주를 만들지 않는다. 패턴만 넘기고 queue-svc가 정한다
    expect(Object.keys(w.isolation.calls[0]!).sort()).toEqual(['eventId', 'eventKey', 'pattern', 'pid']);
  });

  test('F-04-21-consume 후보 중복 표시는 10분 뒤 사라진다', async () => {
    const clock = fakeClock({ now: AT_MS });
    const memory = need(await load<Record<string, unknown>>('../src/modules/scoring/adapters/memory-candidate-dedupe.js'), 'memory-candidate-dedupe 모듈');
    const MemoryDedupe = member<new (c: Clock) => Dedupe>(memory, 'MemoryCandidateDedupe', 'memory-candidate-dedupe.ts');
    const d = new MemoryDedupe(clock);

    await d.mark(KEY(801));
    expect(await d.has(KEY(801))).toBe(true);
    clock.advance(599_999);
    expect(await d.has(KEY(801))).toBe(true);
    clock.advance(1);
    expect(await d.has(KEY(801))).toBe(false);
  });

  test('F-04-21-consume 로그에 pid·eventKey·기기 가명·features 원문·대기표 해시가 없다', async () => {
    const log = recordingLogger();
    const w = await harness({ mode: 'SHADOW', logger: log });
    const pid = 'pid-log-secret-0123456789';
    const eventKey = KEY(901);
    const deviceRef = 'k1.device-secret-ref';
    const feature = 'pointerMoves-987654';
    const ticketHash = 'f'.repeat(64);
    // type-escape: 후보 계약에 없는 칸이 로그로 새는지 보려고 일부러 싣는다(F-04-21-consume, 계획 §3.6)
    const c = { ...candidate({ pid, eventKey }), deviceRef, features: { pointerMoves: feature }, ticketHash } as unknown as ReassessCandidate;

    await w.uc.run(c);
    const secret = new Error(`redis down pid=${pid} eventKey=${eventKey} deviceRef=${deviceRef} ticketHash=${ticketHash} features=${feature}`);
    secret.name = 'QueueDownError';
    (secret as Error & { code?: string }).code = 'QUEUE_DOWN';
    w.isolation.failOnce = secret;
    w.setMode('ENFORCE');
    await expect(w.uc.run({ ...c, eventKey: KEY(902) })).rejects.toThrow('redis down');

    // 정규 로그 줄 trust_reassess_candidate가 있고, 실패 로그도 한 줄 있다
    expect(log.lines.length).toBeGreaterThan(0);
    expect(log.lines.some((l) => l.message.includes('trust_reassess_candidate') || JSON.stringify(l.fields).includes('trust_reassess_candidate'))).toBe(true);
    expect(log.lines.some((l) => l.level === 'warn')).toBe(true);
    const text = JSON.stringify(log.lines);
    // RV-08: 실패 로그는 err.name·err.code만 투영하고 Error.message는 싣지 않는다
    expect(text).toContain('QueueDownError');
    expect(text).toContain('QUEUE_DOWN');
    for (const value of [pid, eventKey, KEY(902), deviceRef, feature, ticketHash]) expect(text).not.toContain(value);
  });
});
