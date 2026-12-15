// F-08-10-tools-2026-12-14(HOT-500, V-T18): 결제와 진입을 한 실행으로 겹치는 실행기(계획 §2 T5, §4).
// 계산·판정은 진짜로 하고, 잠금·회차·파드·파일·시계는 deps로 밖에서 받는다(f0810-overlap.test.mjs의 stage()).
import { resolve } from 'node:path';
import { experimentFor, judgeCompareRun, UsageError } from './split-compare.mjs';
import { paymentVuPlan } from './vu-plan.mjs';
import { parseCadvisor, stageCpuBetween } from './stage-cpu.mjs';
import { executionSegments, mergeSummaries } from './merge.mjs';
import { judgeGenerator, splitConsole, withScenarioErrors } from './results.mjs';
import { journeyProblems, splitPaySteps, summarizeJourney } from '../lib/journey.mjs';

/** 진입 발생기 하나의 몫(entry-scale.mjs GENERATOR_RATE와 같은 값, F-08-2 1 vCPU X₁ 800/s) */
const ENTRY_GENERATOR_RATE = 800;
const PAYMENT_GENERATORS = 3;
const PAYMENT_CPUS = 2;
const PAYMENT_MEMORY_MI = 2816;
const ENTRY_CPUS = 2;
const ENTRY_MEMORY_MI = 2048;
const SEATS_PER_ORDER = 2;
const BATCH_WINDOW_MS = 1_500;
const OPEN_LEAD_MS = 5_000;
const DISPERSAL_WAIT_MS = 12_000;
const START_DIFF_MAX_MS = 2_000;
const OVERLAP_MIN_PCT = 95;
const COVERAGE_MIN_RATIO = 0.98;

const fmt = (n) => String(Math.round(n * 1000) / 1000);
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const finiteOr = (v, fallback = null) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
const metricCount = (metrics, key) => finiteOr(metrics?.[key]?.values?.count, 0);
const metricP99 = (metrics, key) => finiteOr(metrics?.[key]?.values?.['p(99)'], null);
const metricRate = (metrics, key) => finiteOr(metrics?.[key]?.values?.rate, null);

/**
 * `v1 compare` 계획: 일꾼 수·사용자 수·토큰·메모리 합.
 * - 결제: 300/s를 3대(한 대 100/s)로 나누고 CPU 2·메모리 2,816Mi(2,816×0.6÷2=844명 ≥ 800명)
 * - 진입: 한 사람이 토큰 하나, 토큰 = 도착률 × (예열 + 본구간 + 여유 7초) + 2(run.mjs prepareEntryTokens와 같은 셈)
 *   발생기는 800/s마다 하나, CPU 2·메모리 2,048Mi
 * - entry none이면 진입 회차·발생기가 없다.
 * @param {Record<string, any>} a parseCompareArgs 결과
 */
export function comparePlan(a) {
  const payment = {
    users: a.paymentTps * (a.warmupSeconds + a.mainSeconds) + 2,
    generators: PAYMENT_GENERATORS,
    cpus: PAYMENT_CPUS,
    memoryMi: PAYMENT_MEMORY_MI,
  };
  // 계획이 스스로 일꾼 수를 어기지 않는지 시작 전에 확인한다(어기면 UsageError)
  paymentVuPlan({ rate: a.paymentTps, generators: payment.generators, memoryMi: payment.memoryMi });
  let entry = null;
  if (a.entry !== 'none') {
    const tokens = a.entryRate * (a.warmupSeconds + a.mainSeconds + 7) + 2;
    entry = {
      users: tokens,
      generators: Math.max(1, Math.ceil(a.entryRate / ENTRY_GENERATOR_RATE)),
      cpus: ENTRY_CPUS,
      memoryMi: ENTRY_MEMORY_MI,
      tokens,
    };
  }
  const totalMemoryMi = payment.generators * payment.memoryMi + (entry ? entry.generators * entry.memoryMi : 0);
  return { payment, entry, totalMemoryMi };
}

const marksOk = (m) => isObj(m) && Number.isFinite(m.main_start) && Number.isFinite(m.main_end) && m.main_end >= m.main_start;

/**
 * 두 본구간이 겹쳤는지: 겹친 시간이 본구간의 95% [가정] 이상이고 시작 차이가 2초 [가정] 이하여야 한다.
 * 하나도 겹치지 않으면 overlapS는 0이다. 표시가 없으면 겹쳤다고 하지 않는다.
 * @param {{ payment: { main_start?: number, main_end?: number }, entry: { main_start?: number, main_end?: number }, mainS: number }} o
 */
export function judgeOverlap({ payment, entry, mainS } = {}) {
  if (typeof mainS !== 'number' || !Number.isFinite(mainS) || mainS <= 0) return { ok: false, reasons: ['본구간 길이가 틀렸다'], overlapS: 0 };
  if (!marksOk(payment) || !marksOk(entry)) return { ok: false, reasons: ['본구간 표시가 없어 겹침을 잴 수 없다'], overlapS: 0 };
  const overlapMs = Math.max(0, Math.min(payment.main_end, entry.main_end) - Math.max(payment.main_start, entry.main_start));
  const overlapS = overlapMs / 1000;
  const startDiffMs = Math.abs(payment.main_start - entry.main_start);
  const reasons = [];
  // 부동소수 경계를 피하려고 정수 ms로 견준다: 겹친 시간 ≥ 본구간 × 95%
  if (overlapMs * 100 < mainS * 1000 * OVERLAP_MIN_PCT) {
    reasons.push(`본구간이 겹치지 않았다(겹친 시간 ${fmt(overlapS)}초 < 본구간 ${fmt((mainS * OVERLAP_MIN_PCT) / 100)}초의 95%)`);
  }
  if (startDiffMs > START_DIFF_MAX_MS) reasons.push(`본구간이 겹치지 않았다(시작 차이 ${startDiffMs}ms > ${START_DIFF_MAX_MS}ms)`);
  return { ok: reasons.length === 0, reasons, overlapS };
}

function summaryOf(o) {
  if (!o?.summary) return null;
  if (typeof o.summary === 'string') {
    try {
      return JSON.parse(o.summary);
    } catch {
      return null;
    }
  }
  return o.summary;
}

function parseOutput(o, group) {
  const consoleText = typeof o?.console === 'string' ? o.console : '';
  const split = splitPaySteps(consoleText);
  const parsed = splitConsole(split.rest);
  return { marks: parsed.marks, steps: group === 'payment' ? split.steps : [], summary: summaryOf(o) };
}

/** 발생기 하나의 판정과 묶음 이름표(결제 발생기: … / 진입 발생기: …) */
function generatorReasons(label, entries) {
  const reasons = [];
  for (const { p, o, parsed } of entries) {
    if (!o || (o.exit !== 0 && o.exit !== 99) || !parsed.summary) {
      throw new Error(`${label} ${p.name}이 끝나지 못했다(종료 코드 ${o?.exit ?? '?'})`);
    }
    const m = parsed.summary.metrics ?? {};
    const dropped = finiteOr(m.dropped_iterations?.values?.count, 0);
    const scenarioErrors = finiteOr(m.scenario_errors?.values?.count, 0);
    const judge = withScenarioErrors(judgeGenerator({ dropped, cpuMeanPct: o.cpuAvgPct, memMaxPct: o.memMaxPct }), scenarioErrors);
    if (!judge.valid) for (const r of judge.reasons) reasons.push(`${label}: ${r}`);
  }
  return reasons;
}

function aggregateGeneratorStats(entries) {
  let dropped = 0;
  let scenarioErrors = 0;
  let cpuAvgPct = 0;
  let memMaxPct = 0;
  for (const { o, parsed } of entries) {
    const m = parsed.summary?.metrics ?? {};
    dropped += finiteOr(m.dropped_iterations?.values?.count, 0);
    scenarioErrors += finiteOr(m.scenario_errors?.values?.count, 0);
    cpuAvgPct = Math.max(cpuAvgPct, finiteOr(o?.cpuAvgPct, 0));
    memMaxPct = Math.max(memMaxPct, finiteOr(o?.memMaxPct, 0));
  }
  return { dropped, scenarioErrors, cpuAvgPct, memMaxPct };
}

const cleanTag = (s) => String(s ?? 'cmp').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 10) || 'cmp';

function gridForCompare(paymentUsers) {
  const need = paymentUsers * SEATS_PER_ORDER;
  const rows = Math.max(1, Math.ceil(need / 200));
  return { sections: ['A', 'B', 'C', 'D'], rows, perRow: 50 };
}

/**
 * 겹치는 실행기 하나. 회차 둘(결제 P·진입 E)을 열고, 발생기 파드를 모두 준비한 뒤 한 번에 시작하고,
 * 본구간 앞뒤 CPU 표본·여정 기록을 남기고 판정한다. 실패해도 회차 둘·발생기·잠금을 정리한다.
 * @param {Record<string, any>} a parseCompareArgs 결과
 * @param {Record<string, any>} deps stage()가 정한 잠금·회차·파드·파일·시계
 * @returns {Promise<{ exitCode: number, run: Record<string, any>, outDir: string }>}
 */
export async function runCompare(a, deps) {
  const plan = comparePlan(a);
  const outDir = resolve(a.out ?? `.cache/peaket-f10/runs/${a.config}-${a.entry}-r${a.rep}`);
  const tag = cleanTag(a.runId);
  const created = [];
  const seeds = [];
  let locked = false;
  let run = null;
  let caught = null;

  try {
    await deps.lock();
    locked = true;

    const mem = await deps.memory();
    const stageMi = finiteOr(mem?.stageMi, 0);
    const needMi = plan.totalMemoryMi + stageMi;
    if (!Number.isFinite(mem?.dockerMi) || mem.dockerMi < needMi) {
      throw new Error(`Docker 메모리가 모자란다: 필요 ${needMi}Mi(발생기 ${plan.totalMemoryMi}Mi + 무대 ${stageMi}Mi), Docker ${mem?.dockerMi ?? '?'}Mi`);
    }

    const active = await deps.activeEvents();
    if (Array.isArray(active) && active.length > 0) {
      throw new Error(`진행 중인 다른 회차 ${active.length}개가 무대에 남아 있다(${active.slice(0, 3).join(', ')}). 먼저 node loadtest/run.mjs cleanup으로 끝낸다`);
    }

    const now = deps.now();
    const paymentEventId = deps.newEventId();
    const entryEventId = a.entry === 'none' ? null : deps.newEventId();
    const opensAtMs = now + OPEN_LEAD_MS;
    const startsAtMs = now + 24 * 3600_000 + (a.warmupSeconds + a.mainSeconds + 600) * 1000;
    const grid = gridForCompare(plan.payment.users);
    const seatCount = grid.sections.length * grid.rows * grid.perRow;
    const paymentSeed = {
      eventId: paymentEventId,
      opensAtMs,
      startsAtMs,
      seatCount,
      batchWindowMs: BATCH_WINDOW_MS,
      layoutVersion: 1,
    };
    await deps.openEvent(paymentSeed);
    seeds.push(paymentSeed);

    let entrySeed = null;
    if (entryEventId !== null) {
      entrySeed = {
        eventId: entryEventId,
        opensAtMs,
        startsAtMs,
        seatCount,
        batchWindowMs: BATCH_WINDOW_MS,
        layoutVersion: 1,
        pgTps: 1,
        pgKey: `lt-${tag}e`,
      };
      await deps.openEvent(entrySeed);
      seeds.push(entrySeed);
    }

    if (entrySeed !== null) {
      const need = plan.entry.tokens;
      const prep = await deps.prepareTokens({ eventId: entryEventId, need });
      if (!prep || !Number.isSafeInteger(prep.made) || prep.made < need) {
        throw new Error(`사전 검증 토큰이 모자란다: ${prep?.made ?? '?'} < ${need}`);
      }
    }

    const baseEnv = { ...(deps.env ?? {}) };
    const payVus = paymentVuPlan({ rate: a.paymentTps, generators: plan.payment.generators, memoryMi: plan.payment.memoryMi });
    const paymentEnv = {
      ...baseEnv,
      SCENARIO: 'v1-payment.js',
      RATE: a.paymentTps,
      WARM_S: a.warmupSeconds,
      MAIN_S: a.mainSeconds,
      EVENT_ID: paymentEventId,
      USERS: plan.payment.users,
      PRE_VUS: payVus.pre * plan.payment.generators,
      MAX_VUS: payVus.max * plan.payment.generators,
      SEATS_PER_ORDER,
      SECTIONS: grid.sections.join(','),
      ROWS: grid.rows,
      PER_ROW: grid.perRow,
    };
    const entryEnv = plan.entry
      ? {
          ...baseEnv,
          SCENARIO: 'v1-entry.js',
          RATE: a.entryRate,
          WARM_S: a.warmupSeconds,
          MAIN_S: a.mainSeconds,
          EVENT_ID: entryEventId,
          USERS: plan.entry.users,
          ENTRY_VUS: Math.max(100, Math.ceil(a.entryRate * 0.5)),
          TOKENS_FILE: deps.tokensFile ?? '/work/out/prep.ndjson',
        }
      : null;

    const podSpecs = [];
    const addGroup = (group, planPart, env, prefix) => {
      const splitGroup = planPart.generators > 1;
      for (const sg of executionSegments(planPart.generators)) {
        const name = `loadgen-${tag}-${prefix}${sg.index}`;
        podSpecs.push({
          name,
          group,
          index: sg.index,
          segment: sg.segment,
          sequence: sg.sequence,
          cpus: planPart.cpus,
          memoryMi: planPart.memoryMi,
          env: {
            ...env,
            ...(splitGroup
              ? { OUT_DIR: `/work/out/g${sg.index}`, K6_EXECUTION_SEGMENT: sg.segment, K6_EXECUTION_SEGMENT_SEQUENCE: sg.sequence }
              : { OUT_DIR: '/work/out' }),
          },
        });
      }
    };
    addGroup('payment', plan.payment, paymentEnv, 'p');
    if (plan.entry) addGroup('entry', plan.entry, entryEnv, 'e');

    for (const p of podSpecs) {
      await deps.createGenerator(p);
      created.push(p);
    }
    for (const p of podSpecs) await deps.waitReady(p.name);

    // 회차 오픈 뒤 첫 묶음 구간·흩음 시간이 지나야 진입·입장이 선언한 속도로 돈다(run.mjs v1과 같은 셈)
    const readyAtMs = opensAtMs + BATCH_WINDOW_MS + DISPERSAL_WAIT_MS;
    const waitMs = readyAtMs - deps.now();
    if (waitMs > 0) await deps.sleep(waitMs);

    await deps.go();

    // 본구간 시작·끝의 cAdvisor 표본(시작 표시 뒤 본구간의 처음과 끝)
    await deps.sleep(a.warmupSeconds * 1000);
    let beforeText = null;
    let afterText = null;
    try {
      beforeText = await deps.readCpu();
    } catch {
      beforeText = null;
    }
    await deps.sleep(a.mainSeconds * 1000);
    try {
      afterText = await deps.readCpu();
    } catch {
      afterText = null;
    }

    let beforeCpu = null;
    let afterCpu = null;
    try {
      if (beforeText) beforeCpu = parseCadvisor(beforeText);
    } catch {
      beforeCpu = null;
    }
    try {
      if (afterText) afterCpu = parseCadvisor(afterText);
    } catch {
      afterCpu = null;
    }
    let stageCpu = null;
    if (beforeCpu && afterCpu) {
      try {
        stageCpu = stageCpuBetween(beforeCpu, afterCpu, a.mainSeconds);
      } catch {
        stageCpu = null;
      }
    }
    const stageCpuDoc = { seconds: a.mainSeconds, before: beforeCpu, after: afterCpu, pods: stageCpu };

    const collected = [];
    for (const p of podSpecs) {
      const o = await deps.collect(p.name);
      const parsed = parseOutput(o, p.group);
      collected.push({ p, o, parsed });
    }

    const paymentOutputs = collected.filter((x) => x.p.group === 'payment');
    const entryOutputs = collected.filter((x) => x.p.group === 'entry');

    const reasons = [];
    reasons.push(...generatorReasons('결제 발생기', paymentOutputs));
    if (entryOutputs.length) reasons.push(...generatorReasons('진입 발생기', entryOutputs));

    const payMerged = mergeSummaries(paymentOutputs.map((x) => x.parsed.summary));
    const payMetrics = payMerged.metrics;
    const paymentMetrics = paymentOutputs[0]?.parsed.marks ?? {};
    const journeySteps = paymentOutputs.flatMap((x) => x.parsed.steps);
    const journey = summarizeJourney(journeySteps, payMetrics, {
      mainS: a.mainSeconds,
      rate: a.paymentTps,
      mainStartMs: paymentMetrics.main_start,
    });
    reasons.push(...journeyProblems({ steps: journeySteps, counts: payMetrics, journey, rate: a.paymentTps, stageCpu }));

    const paymentReqs = metricCount(payMetrics, 'http_reqs{phase:main,route:payment}');
    const paymentP99Ms = paymentReqs > 0 ? metricP99(payMetrics, 'http_req_duration{phase:main,route:payment}') : null;
    const paymentErrorRate = metricRate(payMetrics, 'http_req_failed{phase:main,route:payment}');
    let entryP99Ms;
    let entryErrorRate;
    let entrySource;
    const events = { payment: paymentEventId, entry: entryEventId };
    if (entryOutputs.length) {
      entrySource = 'load';
      const entryMerged = mergeSummaries(entryOutputs.map((x) => x.parsed.summary));
      const entryMetrics = entryMerged.metrics;
      const sent = metricCount(entryMetrics, 'http_reqs{phase:main,route:entry}');
      const observed = a.mainSeconds > 0 ? sent / a.mainSeconds : 0;
      if (observed < a.entryRate * COVERAGE_MIN_RATIO) {
        reasons.push(`진입 도착률 ${fmt(observed)}/s(계획 ${fmt(a.entryRate)}/s의 98% 미만)`);
      }
      const noToken = metricCount(entryMetrics, 'entry_no_token');
      if (noToken > 0) reasons.push(`사전 검증 토큰 부족 ${noToken}건`);
      entryP99Ms = sent > 0 ? metricP99(entryMetrics, 'http_req_duration{phase:main,route:entry}') : null;
      entryErrorRate = metricRate(entryMetrics, 'http_req_failed{phase:main,route:entry}');
      const entryMarks = entryOutputs[0]?.parsed.marks ?? {};
      const overlap = judgeOverlap({ payment: paymentMetrics, entry: entryMarks, mainS: a.mainSeconds });
      if (!overlap.ok) reasons.push(...overlap.reasons);
    } else {
      entrySource = 'journey';
      const entryStep = journey.steps.find((s) => s.step === 'entry');
      entryP99Ms = entryStep?.p99Ms ?? null;
      entryErrorRate = entryStep ? (entryStep.attempts > 0 ? entryStep.failed / entryStep.attempts : 0) : null;
    }

    let cpuThrottleRatio = null;
    if (stageCpu) {
      const ratios = Object.entries(stageCpu)
        .filter(([pod]) => pod.startsWith('bundle'))
        .map(([, v]) => v?.throttleRatio)
        .filter((v) => typeof v === 'number' && Number.isFinite(v));
      if (ratios.length) cpuThrottleRatio = Math.max(...ratios);
    }
    const metrics = { paymentP99Ms, paymentErrorRate, entryP99Ms, entryErrorRate, cpuThrottleRatio };

    const stats = aggregateGeneratorStats(collected);
    const baseJudge = judgeCompareRun({
      ...a,
      generator: { valid: true, dropped: stats.dropped, cpuAvgPct: stats.cpuAvgPct, memMaxPct: stats.memMaxPct },
      scenarioErrors: stats.scenarioErrors,
      hostSaturated: false,
      metrics,
    });
    const allReasons = [...baseJudge.reasons, ...reasons];
    run = {
      experiment: experimentFor({ config: a.config }),
      config: a.config,
      entry: a.entry,
      rep: a.rep,
      runId: a.runId,
      valid: allReasons.length === 0,
      reasons: allReasons,
      entrySource,
      metrics,
      events,
    };

    await deps.write('journey.json', journey);
    await deps.write('stage-cpu.json', stageCpuDoc);
    await deps.write('comparison-run.json', run);
  } catch (e) {
    caught = e;
  }

  const cleanupErrors = [];
  for (const p of created) {
    try {
      await deps.removeGenerator(p.name);
    } catch (e) {
      cleanupErrors.push(e);
    }
  }
  for (const seed of seeds) {
    try {
      await deps.closeEvent(seed.eventId);
    } catch (e) {
      cleanupErrors.push(e);
    }
  }
  if (locked) {
    try {
      await deps.unlock();
    } catch (e) {
      cleanupErrors.push(e);
    }
  }
  if (caught) throw caught;
  if (cleanupErrors.length) throw cleanupErrors[0];
  return { exitCode: 0, run, outDir };
}

export { UsageError };
