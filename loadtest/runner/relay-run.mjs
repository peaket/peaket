// F-08-9-tools-2026-12-14(HOT-480, V-T27·V-T28·P-T5): 릴레이 장애 실행 경로.
// 정본: docs/verification.md §2.5 '구성'(주입은 결과로 확인한다)·V-T27·V-T28, docs/features/payment.md P-T5.
// 계획: docs/review/plans/F-08-9-tools-2026-12-14.md §2 T4, §4, §5.1.
// 확인(preflight) → 토픽·증거 표 → 소비자 → 같은 실행의 결제 → 쓰기 → 주입 셋 → 남은 행 0까지 기다림(최대 300초) → 세기 →
// judgeRelayRun → relay-run.json·faults.ndjson·timeline.csv. 무대 부품은 deps로 밖에서 받는다(시험이 차례와 판정을 본다).

import { UsageError, faultPlan, judgeRelayRun, relayLoadPlan, summarizeSamples } from './relay-fault.mjs';
import { faultPreflight, scheduleFaults } from './fault-injector.mjs';
import { loadPace } from './relay-evidence.mjs';

const MAX_PAYMENT_USERS = 50_000;
const PAYMENT_WARM_SECONDS = 10;
const PAYMENT_SEATS_PER_ORDER = 2;
const DRAIN_LIMIT_MS = 300_000;
/** 리허설의 고정 장애 시각(본구간 240초, 주입 셋 사이가 30초 넘게 벌어진다) */
export const REHEARSAL_MAIN_SECONDS = 240;
export const REHEARSAL_FAULTS = Object.freeze([
  Object.freeze({ kind: 'leader-stop', atSecond: 60, durationSeconds: 0 }),
  Object.freeze({ kind: 'kafka-stop', atSecond: 120, durationSeconds: 30 }),
  Object.freeze({ kind: 'db-cut', atSecond: 200, durationSeconds: 0 }),
]);

const defaultNow = () => Date.now();
const defaultSleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * v1 relay-fault 실행 계획. 같은 실행의 결제는 본구간 + 10초 예열 × 초당 결제 + 2명이고,
 * 사용자 5만 명 상한을 넘으면 시작하지 않고 되는 --payment-rate를 말한다(UsageError).
 * @param {Record<string, any>} a parseRelayFaultArgs 결과
 * @param {{ checkPaymentLimit?: boolean }} [opt]
 */
export function relayRunPlan(a, opt = {}) {
  if (!a || typeof a !== 'object') throw new UsageError('relay-fault 인자가 없다');
  const mainSeconds = a.mainSeconds;
  const rate = a.rate;
  const checkPaymentLimit = opt.checkPaymentLimit !== false;
  const load = relayLoadPlan({ mainSeconds, rate });
  const faults = a.rehearse ? REHEARSAL_FAULTS.map((f) => ({ ...f })) : faultPlan({ mainSeconds });
  const paymentRate = a.paymentRate;
  if (!Number.isInteger(paymentRate) || paymentRate < 1) throw new UsageError(`--payment-rate가 1 이상 정수가 아니다: ${paymentRate}`);
  const users = (PAYMENT_WARM_SECONDS + mainSeconds) * paymentRate + 2;
  if (checkPaymentLimit && users > MAX_PAYMENT_USERS) {
    const maxRate = Math.floor((MAX_PAYMENT_USERS - 2) / (PAYMENT_WARM_SECONDS + mainSeconds));
    throw new UsageError(
      `같은 실행의 결제는 사용자 5만 명 상한을 넘는다(--payment-rate ${paymentRate}: ${users}명). ` +
        `(10 + ${mainSeconds})초 × 초당 결제 + 2 ≤ 50,000이어야 하므로 --payment-rate는 ${maxRate} 이하다`,
    );
  }
  return {
    mainSeconds,
    rate,
    relay: a.relay ?? 'on',
    rehearse: Boolean(a.rehearse),
    load,
    faults,
    payment: {
      rate: paymentRate,
      users,
      seats: users * PAYMENT_SEATS_PER_ORDER,
      seatsPerOrder: PAYMENT_SEATS_PER_ORDER,
      warmSeconds: PAYMENT_WARM_SECONDS,
      mainSeconds,
    },
    paymentMode: a.paymentMode ?? 'load',
    ...(a.runId !== undefined ? { runId: a.runId } : {}),
  };
}

/** 같은 실행의 결제 확정 p99(전체·브로커 정지부터 2분)와 당기기 반영 수·발생기 유효 */
function paymentFromResult({ plan, payment, result, startMs, faultRecords }) {
  const steps = Array.isArray(result?.steps) ? result.steps : [];
  const confirms = steps.filter((s) => s && s.kind === 'pay_step' && s.step === 'confirm' && s.phase === 'main');
  const values = confirms.map((s) => Number(s.ms)).filter(Number.isFinite);
  const whole = summarizeSamples(values);
  const kafkaFault = plan.faults.find((f) => f.kind === 'kafka-stop');
  const kafkaRecord = faultRecords.find((r) => r.kind === 'kafka-stop');
  const kafkaAtMs = Number.isFinite(Date.parse(kafkaRecord?.startedAt)) ? Date.parse(kafkaRecord.startedAt) : startMs + (kafkaFault?.atSecond ?? 0) * 1000;
  const brokerWindowMs = 120_000;
  const brokerValues = confirms
    .filter((s) => Number.isFinite(Number(s.startedMs)) && Number(s.startedMs) >= kafkaAtMs && Number(s.startedMs) < kafkaAtMs + brokerWindowMs)
    .map((s) => Number(s.ms))
    .filter(Number.isFinite);
  const broker = summarizeSamples(brokerValues);
  return {
    runId: result?.runId,
    mode: plan.paymentMode ?? 'load',
    rate: payment.rate,
    p99Ms: whole.p99,
    p99BrokerRestartMs: broker.p99,
    pullCount: result?.pullCount,
    brokerSamples: broker.count,
    generatorValid: result?.generatorValid === true,
  };
}

function renderTimeline(faultRecords) {
  const lines = ['kind,atSecond,durationSeconds,startedAt,endedAt,applied'];
  for (const r of faultRecords) {
    lines.push([r.kind ?? '', r.atSecond ?? '', r.durationSeconds ?? '', r.startedAt ?? '', r.endedAt ?? '', r.applied === true].join(','));
  }
  return `${lines.join('\n')}\n`;
}

/**
 * 릴레이 장애 실행 하나를 끝까지 돌린다. deps는 무대 부품(시험이 넘기거나 run.mjs의 실제 deps)이다.
 * @param {Record<string, any>} a parseRelayFaultArgs 결과
 * @param {Record<string, any>} deps
 * @returns {Promise<{ outDir: string | undefined, exitCode: number, run: Record<string, any> }>}
 */
export async function runRelayFault(a, deps = {}) {
  const plan = relayRunPlan(a);
  const outDir = a.out;
  const now = typeof deps.now === 'function' ? deps.now : defaultNow;
  const sleep = typeof deps.sleep === 'function' ? deps.sleep : defaultSleep;
  const controller = new AbortController();
  const faultDeps = { ...deps, abortSignal: controller.signal };
  let restored = false;
  const restore = async () => {
    if (restored) return;
    restored = true;
    try {
      if (typeof deps.restore === 'function') await deps.restore();
    } catch {
      // 되돌리기는 끝까지 시도하고 결과를 가리지 않는다
    }
  };
  try {
    const pre = await faultPreflight(deps);
    if (!pre.ok) throw new Error(`장애 주입 전 확인 실패: ${pre.problems.join('; ')}`);
    await deps.prepare(plan);
    await deps.startConsumer(plan);
    const paymentHandle = await deps.startPayment(plan.payment);
    const writer = await deps.startWriter(plan.load);
    const startMs = Number.isFinite(writer?.startMs) ? writer.startMs : now();
    const faultPromise = scheduleFaults(plan.faults, startMs, faultDeps);
    let paymentResult;
    let writerResult;
    let faultRecords;
    try {
      [paymentResult, writerResult, faultRecords] = await Promise.all([Promise.resolve(paymentHandle?.done), Promise.resolve(writer?.done), faultPromise]);
    } catch (e) {
      controller.abort();
      await faultPromise.catch(() => {});
      throw e;
    }
    // 남은 행이 0이 될 때까지 최대 300초 기다린다(읽지 못하면 그대로 판정에 넘긴다)
    const drainStartedMs = now();
    let remainingRows = null;
    for (;;) {
      remainingRows = await deps.remaining();
      if (remainingRows === 0) break;
      if (typeof remainingRows !== 'number' || !Number.isFinite(remainingRows)) break;
      const elapsed = now() - drainStartedMs;
      if (elapsed >= DRAIN_LIMIT_MS) break;
      await sleep(Math.min(1_000, DRAIN_LIMIT_MS - elapsed));
    }
    const counted = {};
    for (const name of ['missing', 'order', 'eventKey', 'duplicates', 'duplicatesAfter', 'keyPartitions', 'hotKeys', 'received']) {
      counted[name] = await deps.count(name);
    }
    const samples = (await deps.samples()) ?? {};
    const unplannedRestarts = await deps.unplannedRestarts();
    const payment = paymentFromResult({ plan, payment: plan.payment, result: paymentResult, startMs, faultRecords });
    const runId = a.runId ?? payment.runId ?? 'f089-relay';
    payment.runId = payment.runId ?? runId;

    const leaderFault = faultRecords.find((r) => r.kind === 'leader-stop');
    const leaderProof = leaderFault?.proof && typeof leaderFault.proof === 'object' ? leaderFault.proof : {};
    const leaderChangeMs = Number.isFinite(leaderProof.leaderChangeMs) ? leaderProof.leaderChangeMs : null;
    let oldLeaderSends = null;
    if (
      leaderFault?.applied === true &&
      typeof leaderProof.pod === 'string' &&
      Number.isFinite(leaderProof.publishedAtResume) &&
      leaderProof.restartsAfter !== undefined &&
      leaderProof.restartsAfter === leaderProof.restartsBefore
    ) {
      try {
        const endPublished = await deps.published(leaderProof.pod);
        if (Number.isFinite(endPublished)) {
          const diff = endPublished - leaderProof.publishedAtResume;
          oldLeaderSends = Number.isFinite(diff) && diff >= 0 ? diff : null;
        }
      } catch {
        oldLeaderSends = null;
      }
    }

    const judgeInput = {
      runId,
      mainSeconds: plan.mainSeconds,
      rate: plan.rate,
      sentRows: plan.load.rows,
      outboxRows: writerResult?.rows,
      receivedRows: counted.received,
      remainingRows,
      missingRows: counted.missing,
      orderViolations: counted.order,
      eventKeyMismatches: counted.eventKey,
      duplicates: counted.duplicates,
      duplicatesAfter: counted.duplicatesAfter,
      keyPartitions: counted.keyPartitions,
      maxKeyRepeats: counted.hotKeys,
      oldLeaderSends,
      payment,
      lagSeconds: samples.lagSeconds,
      batchSeconds: samples.batchSeconds,
      batches: loadPace(writerResult?.batches),
      unplannedRestarts,
      faults: faultRecords,
      leaderChangeMs,
      relayCpuPctPoints: samples.relayCpuPctPoints,
      baseline: samples.baseline,
      ...(plan.rehearse ? { rehearse: true } : {}),
    };
    const judged = judgeRelayRun(judgeInput);
    const run = {
      ...judged,
      runId,
      plan: { mainSeconds: plan.mainSeconds, rate: plan.rate, relay: plan.relay, rehearse: plan.rehearse, faults: plan.faults },
      load: plan.load,
      payment,
      faults: faultRecords,
      judgeInput,
      ...(Number.isFinite(samples.cpuPct) ? { cpuPct: samples.cpuPct } : {}),
    };
    await deps.write('relay-run.json', run);
    await deps.write('faults.ndjson', `${faultRecords.map((r) => JSON.stringify(r)).join('\n')}\n`);
    await deps.write('timeline.csv', renderTimeline(faultRecords));
    return { outDir, exitCode: judged.verdict === 'pass' ? 0 : 1, run };
  } finally {
    await restore();
  }
}
