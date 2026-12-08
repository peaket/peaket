// F-04-21-close 리포트 생성 작업(A-T15 ①②, OPS-250-C ⑥).
// 정본: docs/features/analytics.md §8.2 '생성 작업' [가정](1분, 최근 7일, DONE·판 없음·지금 판이 그 단계일 때만, 한 번 만든 판은 다시 쓰지 않음),
// §10.3 '확인 줄 규칙' [가정](다른 회차·원천 시각 전·확인 대기·늦은 차례 20건, >=x·<=x, 확정 값만 견줌, 결정 ID는 같은 회차·규칙·단계의
// 철회되지 않은 가장 늦은 것), A-T15(docs/features/analytics.md:631). 계획: docs/review/plans/F-04-21-close.md §3.3·§3.4·§4.1.
//
// 약속(.claude/skills/peaket-test-antipatterns):
// - 가짜는 리포트 원천·저장소(짝 가짜)와 시계뿐이다. 생성 응용·결정 기록(HTTP로 만든다)·DecisionLookup 연결·도메인은 진짜를 DI에서 꺼내 쓴다.
// - 시간 값은 정본 [가정]에서 적는다(7일 = 604,800,000ms, 1분 = 60,000ms, 20건). 경계 양쪽을 둔다.
// - 생성기는 AppModule이 조립한 GenerateEventReports(runOnce(nowMs))를 app.get으로 꺼낸다. 작업은 src/jobs/event-report-generate.ts의
//   EventReportGenerateJob(생성기, 로거, { intervalMs?, now? })다(계획 §3.4, 시험이 정한 모양).
// 구현 전 기준 트리에서는 GenerateEventReports·EventReportGenerateJob·결정 경로가 없어 need()·201 단언이 실패한다.
import { createPlatformLogger } from '@peaket/platform';
import { afterEach, describe, expect, test, vi } from 'vitest';
import {
  DAY,
  decisionInput,
  decisionWorld,
  EVENT_A,
  EVENT_B,
  EVENT_C,
  Gate,
  load,
  logSink,
  member,
  MINUTE,
  need,
  payloadOf,
  RULE_HIT,
  RULE_HOLD,
  RULE_MISS,
  SECRET_DECISION,
  SECRET_REVERT,
  SECRET_SUMMARY,
  T0,
  type DecisionWorld,
} from './decision-support.js';

const EVENT_D = '0194f041-0000-7000-8000-00000000d0d1';
const SEVEN_DAYS = 7 * DAY;

type ReportGenerator = { runOnce(nowMs: number): Promise<unknown> };

let worlds: DecisionWorld[] = [];
afterEach(async () => {
  vi.useRealTimers();
  for (const w of worlds) await w.close();
  worlds = [];
});

async function world(o: Parameters<typeof decisionWorld>[0] = {}): Promise<DecisionWorld & { gen: ReportGenerator }> {
  const w = await decisionWorld(o);
  worlds.push(w);
  const mod = need(await load<Record<string, unknown>>('../src/modules/reports/index.js'), 'reports 모듈');
  const Generate = member<abstract new (...a: never[]) => ReportGenerator>(mod, 'GenerateEventReports', 'reports/index.ts');
  const gen: ReportGenerator = need<ReportGenerator>(w.svc.app.get<ReportGenerator>(Generate, { strict: false }), 'AppModule이 조립한 GenerateEventReports');
  return { ...w, gen };
}

async function decide(w: DecisionWorld, o: Record<string, unknown> = {}): Promise<string> {
  const r = await w.create(decisionInput(o));
  expect(r.status, r.raw).toBe(201);
  return String(r.body.decisionId);
}

type Check = { decisionId?: string; metric?: string; target?: string; observed?: number; suggestedResult?: string };
const checksOf = (w: DecisionWorld, eventId: string, stage = 'R1'): Check[] => {
  const put = w.store.puts.filter((p) => p.eventId === eventId && p.stage === stage);
  expect(put, `${eventId} ${stage} 판을 만들지 않았다`).toHaveLength(1);
  return (put[0]!.report.decisionChecks ?? []) as Check[];
};

describe('A-T15 ① 확인 줄', () => {
  test('A-T15 ① 확인 대기 결정의 기대 효과와 다음 회차 값이 다음 리포트 확인 줄로 붙는다', async () => {
    const w = await world();
    await w.seedTrigger(EVENT_A, 'R1');
    await w.seedTrigger(EVENT_B, 'R1');
    await w.seedTrigger(EVENT_C, 'R0');

    // 결정(회차 A·B, 계기 R1). 목표 글과 지표를 바꿔 경계를 본다(정본 '>=x'·'<=x', x는 0~1)
    w.clock.advance(MINUTE);
    const met = await decide(w, { expectedEffect: { metric: 'hold_a', target: '>=0.93' } }); // 0.95 → MET
    w.clock.advance(MINUTE);
    const notMet = await decide(w, { expectedEffect: { metric: 'hold_b', target: '>=0.93' } }); // 0.92 → NOT_MET
    w.clock.advance(MINUTE);
    const edge = await decide(w, { eventId: EVENT_B, expectedEffect: { metric: 'hold_c', target: '>=0.93' } }); // 0.93 → MET(경계)
    w.clock.advance(MINUTE);
    const leEdge = await decide(w, { expectedEffect: { metric: 'fail_d', target: '<=0.05' } }); // 0.05 → MET
    w.clock.advance(MINUTE);
    const leOver = await decide(w, { expectedEffect: { metric: 'fail_e', target: '<=0.05' } }); // 0.06 → NOT_MET
    w.clock.advance(MINUTE);
    const noMetric = await decide(w, { expectedEffect: { metric: 'absent_metric', target: '>=0.5' } }); // 지표 없음
    w.clock.advance(MINUTE);
    const badTarget = await decide(w, { expectedEffect: { metric: 'hold_a', target: '93%' } }); // 목표 글을 못 읽음
    // 붙지 않는 것: 같은 회차(C) 결정, 확인 완료, 철회
    w.clock.advance(MINUTE);
    const sameEvent = await decide(w, { eventId: EVENT_C, triggerStage: 'R0', expectedEffect: { metric: 'hold_a', target: '>=0.5' } });
    w.clock.advance(MINUTE);
    const checked = await decide(w, { expectedEffect: { metric: 'hold_a', target: '>=0.5' } });
    expect((await w.patch(checked, { checkResult: 'MET' }, '"1"')).status).toBe(200);
    w.clock.advance(MINUTE);
    const withdrawn = await decide(w, { expectedEffect: { metric: 'hold_a', target: '>=0.5' } });
    expect((await w.patch(withdrawn, { status: 'WITHDRAWN' }, '"1"')).status).toBe(200);
    // 원천 시각 1ms 전에 만든 결정은 붙고, 원천 시각 뒤에 만든 결정은 붙지 않는다
    const sourceAt = T0 + 30 * MINUTE;
    w.clock.advance(sourceAt - 1 - w.clock.now());
    const justBefore = await decide(w, { expectedEffect: { metric: 'hold_a', target: '>=0.94' } }); // 0.95 → MET
    w.clock.advance(10 * MINUTE);
    const after = await decide(w, { expectedEffect: { metric: 'hold_a', target: '>=0.5' } });

    const metrics = [
      { name: 'hold_a', value: 0.95, final: true },
      { name: 'hold_b', value: 0.92, final: true },
      { name: 'hold_c', value: 0.93, final: true },
      { name: 'fail_d', value: 0.05, final: true },
      { name: 'fail_e', value: 0.06, final: true },
    ];
    // 회차 C의 R1 판(확정), 회차 D의 R0 판(잠정)
    w.source.addRun(EVENT_C, 'R1', 'DONE', sourceAt + MINUTE);
    w.source.currents.set(EVENT_C, payloadOf(EVENT_C, 'R1', { generatedAtMs: sourceAt, metrics }));
    w.source.addRun(EVENT_D, 'R0', 'DONE', sourceAt + MINUTE);
    w.source.currents.set(EVENT_D, payloadOf(EVENT_D, 'R0', { generatedAtMs: sourceAt, metrics: metrics.map((m) => ({ ...m, final: false })) }));
    await w.gen.runOnce(w.clock.now());

    // 결정 시각이 늦은 차례
    expect(checksOf(w, EVENT_C, 'R1')).toEqual([
      { decisionId: justBefore, metric: 'hold_a', target: '>=0.94', observed: 0.95, suggestedResult: 'MET' },
      { decisionId: badTarget, metric: 'hold_a', target: '93%', observed: 0.95, suggestedResult: 'INCONCLUSIVE' },
      { decisionId: noMetric, metric: 'absent_metric', target: '>=0.5', suggestedResult: 'INCONCLUSIVE' },
      { decisionId: leOver, metric: 'fail_e', target: '<=0.05', observed: 0.06, suggestedResult: 'NOT_MET' },
      { decisionId: leEdge, metric: 'fail_d', target: '<=0.05', observed: 0.05, suggestedResult: 'MET' },
      { decisionId: edge, metric: 'hold_c', target: '>=0.93', observed: 0.93, suggestedResult: 'MET' },
      { decisionId: notMet, metric: 'hold_b', target: '>=0.93', observed: 0.92, suggestedResult: 'NOT_MET' },
      { decisionId: met, metric: 'hold_a', target: '>=0.93', observed: 0.95, suggestedResult: 'MET' },
    ]);
    const cIds = checksOf(w, EVENT_C, 'R1').map((c) => c.decisionId);
    for (const id of [sameEvent, checked, withdrawn, after]) expect(cIds).not.toContain(id);

    // R0(잠정) 판은 값이 있어도 모두 판단 불가다. 같은 회차가 아니므로 C의 결정도 붙는다
    const d = checksOf(w, EVENT_D, 'R0');
    expect(d.map((c) => c.decisionId)).toEqual([justBefore, sameEvent, badTarget, noMetric, leOver, leEdge, edge, notMet, met]);
    for (const c of d) expect(c.suggestedResult, c.decisionId).toBe('INCONCLUSIVE');

    // Markdown에도 확인 줄이 있다(같은 JSON에서 그린다)
    const md = w.store.puts.find((p) => p.eventId === EVENT_C)!.markdown;
    expect(md).toContain('## 결정 확인');
    expect(md).toContain(met);
    // API로 내려받은 판이 같은 확인 줄을 준다
    const api = await w.svc.http.inject({ method: 'GET', url: `/v1/ops/events/${EVENT_C}/reports/R1`, headers: w.identity.ops('viewer') });
    expect(api.statusCode, api.payload).toBe(200);
    expect(JSON.parse(api.payload).decisionChecks).toEqual(checksOf(w, EVENT_C, 'R1'));
  });

  test('A-T15 ① 확인 대기가 21건이면 결정 시각이 늦은 20건만 붙는다', async () => {
    const w = await world();
    await w.seedTrigger(EVENT_A, 'R1');
    const made: string[] = [];
    for (let i = 0; i < 21; i += 1) {
      w.clock.advance(MINUTE);
      made.push(await decide(w, { expectedEffect: { metric: RULE_HIT, target: '>=0.9' } }));
    }
    w.clock.advance(MINUTE);
    w.source.addRun(EVENT_C, 'R1', 'DONE', w.clock.now());
    w.source.currents.set(EVENT_C, payloadOf(EVENT_C, 'R1', { generatedAtMs: w.clock.now() }));
    await w.gen.runOnce(w.clock.now() + MINUTE);
    const ids = checksOf(w, EVENT_C, 'R1').map((c) => c.decisionId);
    expect(ids).toEqual(made.slice(1).reverse());
  });
});

describe('A-T15 ② 규칙 판정 줄의 결정 ID', () => {
  test('A-T15 ② 판의 규칙 판정 줄에 같은 회차·규칙·단계의 결정 ID가 붙는다', async () => {
    const w = await world();
    await w.seedTrigger(EVENT_A, 'R0');
    await w.seedTrigger(EVENT_A, 'R1');
    w.clock.advance(MINUTE);
    const older = await decide(w);
    w.clock.advance(MINUTE);
    const latest = await decide(w);
    w.clock.advance(MINUTE);
    const withdrawnLater = await decide(w);
    expect((await w.patch(withdrawnLater, { status: 'WITHDRAWN' }, '"1"')).status).toBe(200);
    w.clock.advance(MINUTE);
    const otherStage = await decide(w, { triggerStage: 'R0' });

    // 버킷에서 A R1 판을 잃었다. 생성 작업이 같은 판을 다시 만들며 결정 ID를 붙인다
    w.store.lost.add(`${EVENT_A}/R1`);
    w.clock.advance(MINUTE);
    w.source.addRun(EVENT_A, 'R1', 'DONE', w.clock.now());
    w.source.currents.set(EVENT_A, payloadOf(EVENT_A, 'R1', { generatedAtMs: w.clock.now() }));
    await w.gen.runOnce(w.clock.now() + MINUTE);

    const put = w.store.puts.filter((p) => p.eventId === EVENT_A && p.stage === 'R1');
    expect(put).toHaveLength(1);
    expect(put[0]!.report.ruleChecks).toEqual([
      { rule: RULE_HIT, verdict: 'TRIGGERED', decisionId: latest },
      { rule: RULE_HOLD, verdict: 'DEFERRED', deferReason: 'QUALITY_FAILED' },
      { rule: RULE_MISS, verdict: 'NOT_TRIGGERED' },
    ]);
    for (const id of [older, withdrawnLater, otherStage]) expect(JSON.stringify(put[0]!.report.ruleChecks)).not.toContain(id);
    expect(put[0]!.markdown).toContain(latest);
    // 같은 회차 결정은 확인 줄에 붙지 않는다
    expect(put[0]!.report.decisionChecks ?? []).toEqual([]);
  });
});

describe('OPS-250-C ⑥ 생성 작업', () => {
  test('OPS-250-C ⑥ 생성 작업은 마감이 끝난 단계의 판을 한 번만 만든다', async () => {
    const w = await world();
    const now = T0 + DAY;
    // E1: R1 DONE·판 없음·지금 판 R1 → 만든다
    w.source.addRun(EVENT_A, 'R1', 'DONE', now - 5 * MINUTE);
    w.source.currents.set(EVENT_A, payloadOf(EVENT_A, 'R1', { generatedAtMs: now - 6 * MINUTE }));
    // E2: R1 DONE 뒤 FAILED가 가장 최근 → 만들지 않는다
    w.source.addRun(EVENT_B, 'R1', 'DONE', now - 50 * MINUTE);
    w.source.addRun(EVENT_B, 'R1', 'FAILED', now - 10 * MINUTE);
    w.source.currents.set(EVENT_B, payloadOf(EVENT_B, 'R1'));
    // E3: R1 DONE인데 지금 판이 이미 R2 → 만들지 않는다(DELAYED로 남는다)
    w.source.addRun(EVENT_C, 'R1', 'DONE', now - 5 * MINUTE);
    w.source.currents.set(EVENT_C, payloadOf(EVENT_C, 'R2'));
    // E4: R0 TIMEOUT → 만들지 않는다
    w.source.addRun(EVENT_D, 'R0', 'TIMEOUT', now - 5 * MINUTE);
    w.source.currents.set(EVENT_D, payloadOf(EVENT_D, 'R0'));

    await w.gen.runOnce(now);
    // 최근 7일(604,800,000ms)을 원천에 묻는다
    expect(w.source.sinceCalls).toEqual([now - SEVEN_DAYS]);
    expect(w.store.puts.map((p) => `${p.eventId}/${p.stage}`)).toEqual([`${EVENT_A}/R1`]);
    const made = w.store.puts[0]!;
    expect(made.generatedAtMs).toBe(now - 6 * MINUTE);
    expect(made.report).toMatchObject({ eventId: EVENT_A, stage: 'R1', generatedAt: new Date(now - 6 * MINUTE).toISOString() });
    expect(made.markdown.startsWith(`# ${EVENT_A} R1 리포트`)).toBe(true);

    // 두 번째 바퀴: 이미 있는 판은 다시 쓰지 않는다
    await w.gen.runOnce(now + MINUTE);
    expect(w.store.puts).toHaveLength(1);

    // API: E1 R1 DONE, E3 R1 DELAYED
    const list = async (e: string) => JSON.parse((await w.svc.http.inject({ method: 'GET', url: `/v1/ops/events/${e}/reports`, headers: w.identity.ops('viewer') })).payload);
    expect((await list(EVENT_A))[1]).toMatchObject({ stage: 'R1', status: 'DONE' });
    expect((await list(EVENT_C))[1]).toMatchObject({ stage: 'R1', status: 'DELAYED' });
  });

  test('OPS-250-C ⑥ 7일 경계: 7일 − 1ms 전에 끝난 단계는 만들고 7일 + 1ms 전은 만들지 않는다', async () => {
    const w = await world();
    const now = T0 + 30 * DAY;
    w.source.addRun(EVENT_A, 'R2', 'DONE', now - SEVEN_DAYS + 1);
    w.source.currents.set(EVENT_A, payloadOf(EVENT_A, 'R2'));
    w.source.addRun(EVENT_B, 'R2', 'DONE', now - SEVEN_DAYS - 1);
    w.source.currents.set(EVENT_B, payloadOf(EVENT_B, 'R2'));
    await w.gen.runOnce(now);
    expect(w.source.sinceCalls).toEqual([now - SEVEN_DAYS]);
    expect(w.store.puts.map((p) => p.eventId)).toEqual([EVENT_A]);
  });

  test('OPS-250-C ⑥ 원천이 죽으면 만들지 않고 다음 바퀴에 다시 하며, 한 회차 실패가 다음 회차를 막지 않는다', async () => {
    const sink = logSink();
    const w = await world({ logs: sink.stream });
    const now = T0 + DAY;
    // 시험 리뷰 FR-4: 원문 글이 든 확인 대기 결정을 먼저 만든다(다른 회차 C가 계기). 그래야 '로그에 원문 없음'이 뜻을 갖는다
    await w.seedTrigger(EVENT_C, 'R1');
    const pending = await decide(w, { eventId: EVENT_C });
    const at = now - 10 * MINUTE; // 판의 원천 시각(결정 시각 T0보다 늦다)
    w.source.addRun(EVENT_A, 'R1', 'DONE', now - 5 * MINUTE);
    w.source.currents.set(EVENT_A, payloadOf(EVENT_A, 'R1', { generatedAtMs: at }));
    w.source.addRun(EVENT_B, 'R1', 'DONE', now - 4 * MINUTE);
    w.source.currents.set(EVENT_B, payloadOf(EVENT_B, 'R1', { generatedAtMs: at }));

    w.source.down = true;
    // 원천 장애는 바퀴 안에서 삼키든 작업이 잡든 판을 만들지 않는다(던짐 여부는 정본이 정하지 않았다)
    await w.gen.runOnce(now).catch(() => undefined);
    expect(w.source.sinceCalls).toEqual([now - SEVEN_DAYS]);
    expect(w.store.puts).toHaveLength(0);
    w.source.down = false;

    // 회차 A의 지금 판을 읽지 못한다. B는 만든다
    w.source.failingCurrent.add(EVENT_A);
    await w.gen.runOnce(now + MINUTE);
    expect(w.store.puts.map((p) => p.eventId)).toEqual([EVENT_B]);
    expect((w.store.puts[0]!.report.decisionChecks ?? []).map((c) => c.decisionId)).toEqual([pending]);
    // 실패 로그는 회차 ID·단계를 싣는다
    const failLines = sink.lines.filter((l) => l.includes(EVENT_A));
    expect(failLines.length).toBeGreaterThanOrEqual(1);
    expect(failLines.some((l) => l.includes('R1'))).toBe(true);

    // 결정을 읽어 확인 줄까지 만든 뒤 저장에서 실패한다(회차 D). 실패 로그에 결정 원문이 없어야 한다
    w.source.addRun(EVENT_D, 'R1', 'DONE', now - 3 * MINUTE);
    w.source.currents.set(EVENT_D, payloadOf(EVENT_D, 'R1', { generatedAtMs: at }));
    w.store.failingPut.add(EVENT_D);
    await w.gen.runOnce(now + 2 * MINUTE).catch(() => undefined);
    expect(w.store.rejected.map((r) => r.eventId)).toContain(EVENT_D);
    const rejected = w.store.rejected.find((r) => r.eventId === EVENT_D)!;
    expect((rejected.report.decisionChecks ?? []).map((c) => c.decisionId)).toEqual([pending]);
    const dLines = sink.lines.filter((l) => l.includes(EVENT_D));
    expect(dLines.length).toBeGreaterThanOrEqual(1);
    expect(dLines.some((l) => l.includes('R1'))).toBe(true);
    for (const l of sink.lines) for (const s of [SECRET_SUMMARY, SECRET_DECISION, SECRET_REVERT, 'ZQX1', 'ZQX2', 'ZQX3']) expect(l).not.toContain(s);

    // 다음 바퀴에 A·D를 다시 해서 만든다
    w.source.failingCurrent.delete(EVENT_A);
    w.store.failingPut.delete(EVENT_D);
    await w.gen.runOnce(now + 3 * MINUTE);
    expect(w.store.puts.map((p) => p.eventId).sort()).toEqual([EVENT_A, EVENT_B, EVENT_D].sort());
  });

  test('OPS-250-C ⑥ 두 파드가 같은 순간 돌아도 판은 하나이고 본문이 같다', async () => {
    const w = await world();
    const now = T0 + DAY;
    w.source.addRun(EVENT_A, 'R3', 'DONE', now - MINUTE);
    w.source.currents.set(EVENT_A, payloadOf(EVENT_A, 'R3'));
    await Promise.all([w.gen.runOnce(now), w.gen.runOnce(now)]);
    const stored = await w.store.inner.get(EVENT_A, 'R3');
    expect(stored?.stage).toBe('R3');
    expect(w.store.puts.length).toBeGreaterThanOrEqual(1);
    expect(new Set(w.store.puts.map((p) => JSON.stringify(p))).size).toBe(1);
  });

  test('OPS-250-C ⑥ 작업은 1분마다 돌고 겹친 틱은 건너뛴다', async () => {
    const w = await world();
    const jobMod = need(await load<Record<string, unknown>>('../src/jobs/event-report-generate.js'), 'jobs/event-report-generate 모듈');
    const Job = member<new (gen: ReportGenerator, logger: ReturnType<typeof createPlatformLogger>, o?: { intervalMs?: number; now?: () => number }) => { start(): void; stop(): void; runOnce(): Promise<void> }>(
      jobMod,
      'EventReportGenerateJob',
      'jobs/event-report-generate.ts',
    );
    const logger = createPlatformLogger({ service: 'ops-svc', env: 'ci', version: 'test', clock: w.clock, level: 'info', destination: logSink().stream });

    // 겹친 틱: 첫 바퀴가 원천에서 멈춘 동안 두 번째 바퀴는 원천을 부르지 않는다
    const job = new Job(w.gen, logger, { now: () => w.clock.now() });
    const gate = new Gate();
    w.source.gate = gate.promise;
    let entered!: () => void;
    const inside = new Promise<void>((r) => (entered = r));
    w.source.onEnter = () => entered();
    const first = job.runOnce();
    await inside;
    await job.runOnce();
    expect(w.source.sinceCalls).toHaveLength(1);
    gate.open();
    await first;
    w.source.gate = undefined;
    w.source.onEnter = undefined;
    await job.runOnce();
    expect(w.source.sinceCalls).toHaveLength(2);

    // 1분(60,000ms) 주기: 59,999ms에는 아직, 60,000ms에 한 번
    // 시험 리뷰 FR-5: 타이머 종류(setInterval·이어 거는 setTimeout)는 정본이 정하지 않았다. 주기와 겹침 막기만 본다
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
    const timed = new Job(w.gen, logger, { now: () => w.clock.now() });
    timed.start();
    await vi.advanceTimersByTimeAsync(59_999);
    expect(w.source.sinceCalls).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(w.source.sinceCalls).toHaveLength(3);
    timed.stop();
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(w.source.sinceCalls).toHaveLength(3);
  });
});
