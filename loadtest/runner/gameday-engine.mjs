// Game Day 훈련 하나를 끝까지 돌리는 틀: 대상 확인 → 준비 확인 → 평소 관측 → 주입 → 걸림 확인 → 관측 → 되돌리기 → 복구 확인 → 판정.
//
// 정본: docs/observability.md §12, docs/verification.md §5.2, docs/perf-ledger.md §8.
// 계획: docs/review/plans/GAMEDAY-prep-2026-12-24.md.
//
// 지키는 규칙
// - 주입이 실제로 걸렸음을 결과로 확인하지 못하면 '판정 못 함'이다. 명령이 성공했다는 것은 증거가 아니다.
// - 되돌리는 순서는 바꾸기 전에 일지 파일에 적는다. 도중에 죽어도 다음 실행이 `--restore`로 되돌린다.
// - 되돌리지 못한 일지가 있으면 새 훈련을 시작하지 않는다.
// 이 파일은 kubectl·docker를 부르지 않는다. 무대 부품은 deps로 받는다(실제 부품은 gameday-kube.mjs).
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export const ENGINE_DEFAULTS = Object.freeze({
  baselineSec: 30,
  sampleEverySec: 2,
  proofTimeoutSec: 30,
  /** 되돌린 뒤 복구를 기다리는 상한 */
  recoverySec: 180,
  afterSec: 20,
  /** 평소·장애 구간마다 있어야 하는 표본 수. 모자라면 판정하지 않는다 */
  minSamples: 5,
  /** 탐지 상한(K8, docs/observability.md §12) */
  detectSec: 60,
  minFreeMemoryGb: 5,
  maxHostCpuPct: 85,
});

const errorText = (e) => (e instanceof Error ? e.message : String(e ?? '알 수 없는 오류'));

/** 되돌리기 일지. 단계는 바꾸기 전에 적고, 되돌린 것만 지운다 */
export function openJournal(file) {
  const read = () => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null);
  const write = (v) => {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(`${file}.tmp`, `${JSON.stringify(v, null, 2)}\n`);
    renameSync(`${file}.tmp`, file);
  };
  return {
    file,
    pending: () => read(),
    begin(head) {
      if (read()) throw new Error(`되돌리지 못한 훈련이 남아 있다: ${file}. 먼저 --restore로 되돌린다`);
      write({ ...head, steps: [] });
    },
    add(step) {
      const cur = read();
      if (!cur) throw new Error('일지를 열지 않고 바꾸려 했다');
      cur.steps.push(step);
      write(cur);
    },
    /** 뒤에서부터 되돌린다. 실패한 단계는 남기고 나머지는 끝까지 시도한다 */
    async undoAll(undo) {
      const cur = read();
      if (!cur) return { ok: true, problems: [], results: [] };
      const left = [];
      const problems = [];
      const results = [];
      for (const step of [...cur.steps].reverse()) {
        try {
          results.push({ op: step.op, value: await undo(step) });
        } catch (e) {
          left.unshift(step);
          problems.push(`${step.op}: ${errorText(e)}`);
        }
      }
      if (left.length) write({ ...cur, steps: left });
      else rmSync(file, { force: true });
      return { ok: left.length === 0, problems, results };
    },
  };
}

const phaseOf = (samples, phase) => samples.filter((s) => s.phase === phase);
const isNumber = (v) => typeof v === 'number' && Number.isFinite(v);

/** 관측값 하나의 꺼내기 도우미. 읽지 못한 표본은 0이 아니라 없는 것으로 본다 */
export const read = Object.freeze({
  metric: (samples, key) => samples.map((s) => s.metrics?.[key]).filter(isNumber),
  max: (values) => (values.length ? Math.max(...values) : null),
  min: (values) => (values.length ? Math.min(...values) : null),
});

export const ok = (evidence) => ({ status: 'ok', evidence });
export const fail = (evidence) => ({ status: 'fail', evidence });
export const unknown = (evidence) => ({ status: 'unknown', evidence });

/**
 * 훈련 하나의 판정. 순수 함수다.
 * - 불변식 위반과 틀린 기대 대응은 '미달'이다.
 * - 준비 안 됨·주입 확인 못 함·표본 모자람·경보 규칙 없음·복구 확인 못 함·정본의 일부만 확인함은 '판정 못 함'이다.
 * - 호스트가 포화됐으면 '무효'다. 다만 불변식 위반은 포화와 상관없이 '미달'이다.
 */
export function judgeDrill(spec, run = {}, limits = ENGINE_DEFAULTS) {
  const samples = Array.isArray(run.samples) ? run.samples : [];
  const during = phaseOf(samples, 'fault');
  const baseline = phaseOf(samples, 'baseline');
  const unsure = [];
  const wrong = [];
  const checks = [];
  let detectionSec = null;
  const done = (verdict, reasons) => ({ verdict, reasons, detectionSec, checks });

  if (run.missing?.length) return done('판정 못 함', run.missing.map((m) => `무대 준비: ${m}`));
  if (run.injection?.proven !== true) {
    return done('판정 못 함', [`주입이 걸렸음을 확인하지 못했다${run.injection?.evidence ? `: ${run.injection.evidence}` : ''}`]);
  }

  const evaluate = (list, kind) => {
    for (const c of list ?? []) {
      let r;
      try {
        r = c.judge({ baseline, during, after: phaseOf(samples, 'after'), run });
      } catch (e) {
        r = unknown(errorText(e));
      }
      if (!r || !['ok', 'fail', 'unknown'].includes(r.status)) r = unknown('판정 함수가 결과를 내지 않았다');
      checks.push({ kind, name: c.name, ...r });
      if (r.status === 'fail') wrong.push(`${c.name}: ${r.evidence}`);
      if (r.status === 'unknown') unsure.push(`${c.name}: ${r.evidence}`);
    }
  };
  evaluate(spec.invariants, '불변식');
  if (wrong.length) return done('미달', wrong);

  const cpu = read.max(samples.map((s) => s.hostCpuPct).filter(isNumber));
  if (cpu === null) unsure.push('호스트 CPU를 읽지 못했다');
  else if (cpu >= limits.maxHostCpuPct) return done('무효', [`호스트 CPU가 ${cpu}%까지 올랐다`]);

  if (run.injection.heldUntilEnd !== true) unsure.push('장애가 관측이 끝날 때까지 걸려 있었는지 확인하지 못했다');
  if (baseline.length < limits.minSamples) unsure.push(`평소 표본이 ${baseline.length}개뿐이다(최소 ${limits.minSamples}개)`);
  if (during.length < limits.minSamples) unsure.push(`장애 중 표본이 ${during.length}개뿐이다(최소 ${limits.minSamples}개)`);
  if (spec.traffic) {
    const rate = read.max(read.metric(baseline, spec.traffic));
    if (!(rate > 0)) unsure.push(`평소 구간에 부하가 없다(${spec.traffic})`);
  }

  // 경보: 규칙이 실려 있지 않으면 울리지 않은 것을 '미달'로 적지 않는다(잴 수 없었던 것이다)
  if (!spec.alerts?.length && !spec.quietAlerts?.length) {
    unsure.push(`경보: ${spec.alertGap ?? '정본의 기대 경보에 맞는 규칙이 없다'}`);
  } else if (spec.alerts?.length) {
    const loaded = spec.alerts.filter((a) => run.rules?.includes(a));
    if (loaded.length === 0) {
      unsure.push(`경보 규칙이 Prometheus에 실려 있지 않다: ${spec.alerts.join(', ')}`);
    } else if (baseline.some((s) => s.alerts?.some((a) => loaded.includes(a)))) {
      unsure.push('주입 전부터 같은 경보가 울리고 있어 탐지 시간을 잴 수 없다');
    } else if (!during.some((s) => Array.isArray(s.alerts))) {
      unsure.push('장애 중 경보 상태를 읽지 못했다');
    } else {
      const first = during.find((s) => s.alerts?.some((a) => loaded.includes(a)));
      // 경보 길을 세웠으면 사람에게 알림이 간 때(T1)까지 잰다. 없으면 조건을 알아챈 때(T1p)까지다
      const notified = run.notifications?.filter((n) => n.at >= run.injection.atMs && n.ids.some((id) => loaded.includes(id))).map((n) => n.at);
      if (spec.k8 && !run.notifications) unsure.push('Alertmanager 알림 시각이 없어 K8로 셀 수 없다(stage-up으로 경보 길을 세운다)');
      if (!first) wrong.push(`경보가 울리지 않았다: ${loaded.join(', ')}`);
      else if (run.notifications && notified.length === 0) wrong.push(`경보는 울렸지만 알림이 가지 않았다: ${loaded.join(', ')}`);
      else {
        detectionSec = Math.round(((notified?.length ? Math.min(...notified) : first.atMs) - run.injection.atMs) / 100) / 10;
        const limit = spec.detectSec ?? limits.detectSec;
        if (detectionSec > limit) wrong.push(`탐지 ${detectionSec}초가 ${limit}초를 넘었다`);
      }
    }
  }

  // 울리면 안 되는 경보: 규칙이 실려 있어야 '조용했다'고 말할 수 있다
  for (const quiet of spec.quietAlerts ?? []) {
    if (!run.rules?.includes(quiet)) unsure.push(`경보 규칙이 Prometheus에 실려 있지 않다: ${quiet}`);
    else if (during.some((s) => s.alerts?.includes(quiet))) wrong.push(`울리지 않아야 할 경보가 울렸다: ${quiet}`);
  }

  evaluate(spec.checks, '기대 대응');

  if (run.recovery?.undone !== true) unsure.push('무대를 되돌리지 못했다');
  if (typeof run.recovery?.recovered !== 'boolean') unsure.push('복구를 확인하지 못했다');
  else if (!run.recovery.recovered) wrong.push(`되돌린 뒤 ${run.recovery.limitSec}초 안에 복구되지 않았다: ${run.recovery.evidence}`);

  for (const gap of spec.notCovered ?? []) unsure.push(`이 무대가 보지 못하는 것: ${gap}`);
  if (run.error) unsure.push(`도중에 멈췄다: ${run.error}`);

  if (wrong.length) return done('미달', [...wrong, ...unsure]);
  if (unsure.length) return done('판정 못 함', unsure);
  return done('통과', []);
}

/**
 * 훈련 하나를 돌린다. 되돌리기와 복구 확인은 어떤 길로 끝나도 한다.
 * @param {object} spec gameday-drills.mjs의 훈련
 * @param {object} deps guard·preflight·sample·inject·prove·undo·recovered·rules·now·sleep
 * @param {{ journal: ReturnType<typeof openJournal>, signal?: AbortSignal, log?: (s: string) => void, limits?: object }} o
 */
export async function runDrill(spec, deps, o) {
  const limits = { ...ENGINE_DEFAULTS, ...o.limits };
  const log = o.log ?? (() => {});
  const { now, sleep } = deps;
  const run = { drill: spec.id, startedAt: new Date(now()).toISOString(), missing: [], samples: [], rules: null, injection: null, recovery: null };
  const stopIfAsked = () => { if (o.signal?.aborted) throw new Error('중단 요청을 받았다'); };
  const observe = async (phase, seconds) => {
    const end = now() + seconds * 1000;
    do {
      stopIfAsked();
      const at = now();
      try {
        run.samples.push({ ...(await deps.sample(spec)), atMs: at, phase });
      } catch (e) {
        run.samples.push({ atMs: at, phase, error: errorText(e) });
      }
      const wait = at + limits.sampleEverySec * 1000 - now();
      if (wait > 0) await sleep(wait);
    } while (now() < end);
  };

  // 대상이 다르면 아무것도 읽거나 바꾸지 않는다(던진다)
  await deps.guard(spec);
  if (o.journal.pending()) throw new Error(`되돌리지 못한 훈련이 남아 있다: ${o.journal.file}. 먼저 --restore로 되돌린다`);

  run.missing = await deps.preflight(spec, limits);
  if (run.missing.length) return { ...run, ...judgeDrill(spec, run, limits) };

  o.journal.begin({ drill: spec.id, stage: spec.stage, startedAt: run.startedAt });
  try {
    run.rules = await deps.rules();
    log('평소 관측');
    await observe('baseline', limits.baselineSec);
    stopIfAsked();
    if (spec.traffic && !(read.max(read.metric(run.samples, spec.traffic)) > 0)) {
      run.missing.push(`평소 구간에 부하가 없다(${spec.traffic}). 부하를 먼저 켠다`);
      throw new Error('부하가 없어 주입하지 않았다');
    }

    log('장애 주입');
    run.injection = { atMs: now(), at: new Date(now()).toISOString(), proven: false, evidence: '' };
    const handle = await deps.inject(spec.fault, (step) => o.journal.add(step));
    if (spec.oneShot) run.injection.handle = handle;
    const proofEnd = now() + (spec.proofTimeoutSec ?? limits.proofTimeoutSec) * 1000;
    for (;;) {
      stopIfAsked();
      const proof = await deps.prove(spec.fault, handle);
      run.injection.evidence = proof.evidence;
      if (proof.ok === true) { run.injection.proven = true; run.injection.provenAt = new Date(now()).toISOString(); break; }
      if (now() >= proofEnd) break;
      await sleep(500);
    }
    // 스스로 시작하는 장애(부하 도구가 만드는 것)는 걸린 것을 본 때부터 잰다
    if (run.injection.proven && spec.fault.selfStarting) run.injection.atMs = now();
    if (run.injection.proven) {
      log(`걸림 확인: ${run.injection.evidence}`);
      await observe('fault', spec.holdSec);
      if (spec.oneShot) run.injection.heldUntilEnd = true;
      else {
        const still = await deps.prove(spec.fault, handle);
        run.injection.heldUntilEnd = still.ok === true;
        if (!still.ok) run.injection.evidenceAtEnd = still.evidence;
      }
    }
  } catch (e) {
    run.error = errorText(e);
  } finally {
    log('되돌리기');
    const undoneAt = now();
    const undone = await o.journal.undoAll((step) => deps.undo(step));
    run.recovery = { undone: undone.ok, problems: undone.problems, results: undone.results, limitSec: spec.recoverySec ?? limits.recoverySec };
    // 주입하지 못했어도 무대가 멀쩡한지는 본다
    const end = now() + run.recovery.limitSec * 1000;
    try {
      for (;;) {
        const r = await deps.recovered(spec);
        run.recovery.evidence = r.evidence;
        if (r.ok === true) { run.recovery.recovered = true; run.recovery.seconds = Math.round((now() - undoneAt) / 100) / 10; break; }
        if (now() >= end) { run.recovery.recovered = false; break; }
        await sleep(1000);
      }
    } catch (e) {
      run.recovery.evidence = errorText(e);
    }
    run.notifications = (await deps.notifications?.()) ?? null;
    if (run.injection?.proven && !run.error) await observe('after', limits.afterSec).catch((e) => { run.error = errorText(e); });
  }
  run.endedAt = new Date(now()).toISOString();
  return { ...run, ...judgeDrill(spec, run, limits) };
}
