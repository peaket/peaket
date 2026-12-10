// F-05-9 K10 측정 판정기(계획 docs/review/plans/F-05-9.md §5).
// 제품 코드가 아니다. 하네스가 모은 표본을 정본의 판정 기준(O-T40·O-T41)으로 가르는 순수 함수만 둔다.
// 정본: docs/features/offline-gate.md §11 O-T40·O-T41, docs/quality/quality-requirements.md QR-SA-1·QR-PE-4,
//       docs/verification.md §3.5(측정 정직성), docs/perf-ledger.md §7(표시 규칙).
// 표시: 결과는 '실측(PC)'에 무대 'Chromium 흉내(실제 관리형 기기 아님)'를 붙인다. 실제 기기 값이 아니다.

/** 정본의 [가정] 값과 이 계획이 정한 측정 상수. 값을 바꾸면 계획 §5도 함께 고친다. */
export const K10 = Object.freeze({
  /** O-T40: 정상 티켓 300건 [가정] */
  transitionScans: 300,
  /** O-T40: 150번째 무렵에 비행기 모드를 켠다 [가정] */
  transitionAt: 150,
  /** O-T40: 다시 켠 뒤 더 보는 30건(이 계획의 복구 확인) */
  recoveryScans: 30,
  /** O-T40: QR을 대는 간격 2초 [가정] */
  intervalMs: 2_000,
  /** O-T40: 간격 중앙값이 2초 ±150ms를 벗어나면 실패(브라우저 타이머 흔들림 허용) */
  intervalToleranceMs: 150,
  /** O-T40: 한 번이라도 2.5초를 넘으면 실패(창이 1분에서 크게 벗어난다) */
  intervalMaxMs: 2_500,
  /** O-T41: 사람 역할 20명 [가정] */
  lanePeople: 20,
  /** O-T41: 온라인·오프라인 10분씩 [가정] */
  laneWindowMs: 600_000,
  /** NFR-010·QR-PE-4: 판정 p95 150ms 이하 */
  passMs: 150,
  /** QR-SA-1: 오프라인 분당 통과 인원이 온라인의 90% [가정] 이상 */
  laneRatioPercent: 90,
  /** 이 계획: QR을 댄 뒤 3초가 지나도 판정이 없으면 '멈춘 시간'으로 센다 */
  stoppedAfterMs: 3_000,
  /** 하네스가 판정을 기다리는 상한. 넘으면 결과 없음으로 기록한다 */
  scanTimeoutMs: 10_000,
});

/** 숫자만 남긴다(정렬은 하지 않는다). */
function numbers(values) {
  return (Array.isArray(values) ? values : []).filter((v) => typeof v === 'number' && Number.isFinite(v));
}

/**
 * 가까운 차례(nearest-rank) 백분위. p95는 '100건 가운데 95건'이므로
 * ceil(0.95 × n)번째로 작은 값을 고른다(보간하지 않는다).
 * @param {number[]} values
 * @param {number} p 0~1
 * @returns {number|undefined}
 */
export function percentile(values, p) {
  const sorted = numbers(values).sort((a, b) => a - b);
  if (sorted.length === 0) return undefined;
  if (!(p >= 0 && p <= 1)) throw new Error(`백분위 p는 0~1이어야 한다: ${p}`);
  const rank = Math.max(1, Math.ceil(p * sorted.length));
  return sorted[Math.min(sorted.length, rank) - 1];
}

/** 중앙값. 짝수 개면 가운데 둘의 평균이다. */
export function median(values) {
  const sorted = numbers(values).sort((a, b) => a - b);
  if (sorted.length === 0) return undefined;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** 분당 처리량. 창 길이가 0 이하이면 undefined. */
export function throughputPerMinute(count, windowMs) {
  if (!(windowMs > 0) || !(count >= 0)) return undefined;
  return (count * 60_000) / windowMs;
}

/** 비율(%). 표시용이다. 판정은 meetsRatio로 한다(부동소수 오차를 피한다). */
export function ratioPercent(part, whole) {
  if (!(whole > 0) || !(part >= 0)) return undefined;
  return (part / whole) * 100;
}

/**
 * `part ÷ whole ≥ thresholdPercent`를 정수 곱으로 센다.
 * 27/30 = 90.0%는 통과, 26.9/30 = 89.7%는 실패다.
 */
export function meetsRatio(part, whole, thresholdPercent) {
  if (!(whole > 0) || !(part >= 0)) return false;
  return part * 100 >= whole * thresholdPercent;
}

/**
 * O-T40의 전환 일정. 1~149는 온라인, 150~300은 오프라인, 301~330은 복구(온라인)다.
 * 150번째 QR을 넣기 전에 비행기 모드를 켠다.
 */
export function transitionPlan({ total = K10.transitionScans, switchAt = K10.transitionAt, recovery = K10.recoveryScans } = {}) {
  if (!Number.isInteger(total) || total <= 0) throw new Error(`total은 1 이상의 정수여야 한다: ${total}`);
  if (!Number.isInteger(switchAt) || switchAt < 1 || switchAt > total) throw new Error(`switchAt은 1~total이어야 한다: ${switchAt}`);
  if (!Number.isInteger(recovery) || recovery < 0) throw new Error(`recovery는 0 이상의 정수여야 한다: ${recovery}`);
  return [
    ...Array.from({ length: total }, (_, i) => ({ index: i + 1, phase: i + 1 < switchAt ? 'online' : 'offline' })),
    ...Array.from({ length: recovery }, (_, i) => ({ index: total + i + 1, phase: 'recovery' })),
  ];
}

/**
 * O-T40의 '전환 앞뒤 1분' 창을 2초 간격의 건 번호로 바꾼다.
 * 기본은 150번째 앞뒤 30건(120~180)과 복구 30건(301~330)이다.
 */
export function transitionWindowIndexes({ switchAt = K10.transitionAt, total = K10.transitionScans, recovery = K10.recoveryScans, windowScans = 30 } = {}) {
  const before = Math.max(1, switchAt - windowScans);
  const after = Math.min(total, switchAt + windowScans);
  const windows = [[before, after]];
  if (recovery > 0) windows.push([total + 1, total + recovery]);
  return windows;
}

/**
 * O-T40의 QR을 댄 간격. `scans`는 `presentedAtMs`(페이지 시계)를 가진 측정 표본이다.
 * `previousPresentedAtMs`를 주면 예열 마지막 QR에서 첫 측정 QR까지의 간격도 넣는다.
 * 판정: 중앙값이 2초 ±150ms, 2.5초 넘는 간격 0, 2.15초 초과(overrun) 0.
 */
export function intervalStatsOf(scans, { previousPresentedAtMs, targetMs = K10.intervalMs, toleranceMs = K10.intervalToleranceMs, maxMs = K10.intervalMaxMs } = {}) {
  const points = (Array.isArray(scans) ? scans : [])
    .filter((s) => Number.isFinite(s?.presentedAtMs) && s.presentedAtMs > 0)
    .sort((a, b) => a.index - b.index);
  const times = [];
  if (Number.isFinite(previousPresentedAtMs) && previousPresentedAtMs > 0 && points.length > 0) times.push(points[0].presentedAtMs - previousPresentedAtMs);
  for (let i = 1; i < points.length; i++) times.push(points[i].presentedAtMs - points[i - 1].presentedAtMs);
  const intervals = times.filter((v) => Number.isFinite(v) && v > 0);
  return {
    targetMs,
    toleranceMs,
    maxMs,
    intervals,
    medianMs: median(intervals),
    maxIntervalMs: intervals.length > 0 ? Math.max(...intervals) : undefined,
    overruns: intervals.filter((v) => v > targetMs + toleranceMs).length,
  };
}

/** O-T41의 사람 20명과 10분 창. */
export function lanePlan({ people = K10.lanePeople, windowMs = K10.laneWindowMs } = {}) {
  if (!Number.isInteger(people) || people <= 0) throw new Error(`people은 1 이상의 정수여야 한다: ${people}`);
  if (!(windowMs > 0)) throw new Error(`windowMs는 0보다 커야 한다: ${windowMs}`);
  return { people: Array.from({ length: people }, (_, i) => i), windowMs };
}

/**
 * '판정이 멈춘 시간'(ms). QR을 댄 뒤 3초를 넘긴 대기만 센다.
 * 결과가 없으면 하네스의 기다림 상한(scanTimeoutMs)을 대기로 본다.
 * @param {{presentedAtMs?: number, verdictAtMs?: number}[]} samples
 */
export function stoppedTimeMs(samples, { stoppedAfterMs = K10.stoppedAfterMs, scanTimeoutMs = K10.scanTimeoutMs } = {}) {
  let total = 0;
  for (const s of Array.isArray(samples) ? samples : []) {
    if (!Number.isFinite(s?.presentedAtMs)) continue;
    const latency = hasVerdict(s) ? s.verdictAtMs - s.presentedAtMs : scanTimeoutMs;
    if (latency > stoppedAfterMs) total += latency - stoppedAfterMs;
  }
  return total;
}

/** 판정 화면이 실제로 뜬 표본인가. 하네스는 결과가 없으면 0을 적는다(0은 '없음'이다). */
function hasVerdict(s) {
  return Number.isFinite(s?.verdictAtMs) && s.verdictAtMs > 0;
}

function latencyOf(s) {
  return Number.isFinite(s?.presentedAtMs) && hasVerdict(s) ? s.verdictAtMs - s.presentedAtMs : undefined;
}

/**
 * O-T40 판정. `run.scans`는 `{index, phase, presentedAtMs, decodedAtMs, verdictAtMs, result, error?}`다.
 * 통과: 300+30건, 결과 없음 0, 정상 티켓이 모두 PASS, 평소 p95 ≤ 150ms, 전환 앞뒤 최대 ≤ 150ms,
 *       멈춘 시간 0ms, 큐 0, 올린 기록에 빠짐·중복 0.
 */
export function judgeTransition(run, opts = {}) {
  const passMs = opts.passMs ?? K10.passMs;
  const stoppedAfterMs = opts.stoppedAfterMs ?? K10.stoppedAfterMs;
  const scanTimeoutMs = opts.scanTimeoutMs ?? K10.scanTimeoutMs;
  const reasons = [];
  if (run?.valid === false) reasons.push(`무효 실행: ${(Array.isArray(run.invalidReasons) && run.invalidReasons.length ? run.invalidReasons.join(' / ') : '까닭 없음')}`);
  const scans = Array.isArray(run?.scans) ? run.scans : [];
  const expectedScans = run?.expectedScans ?? K10.transitionScans + K10.recoveryScans;
  if (scans.length !== expectedScans) reasons.push(`판정 ${scans.length}/${expectedScans}건: 빠지거나 더 있다`);

  const missing = scans.filter((s) => !hasVerdict(s));
  if (missing.length > 0) reasons.push(`결과 없음 ${missing.length}건`);
  const errors = scans.filter((s) => s?.error || s?.result !== 'PASS');
  if (errors.length > 0) reasons.push(`오류·비정상 판정 ${errors.length}건`);

  const ticketIds = scans.map((s) => s?.ticketId).filter((v) => typeof v === 'string' && v.length > 0);
  if (ticketIds.length !== scans.length) reasons.push('티켓 ID가 없는 판정이 있다');
  const uniqueTickets = new Set(ticketIds);
  if (uniqueTickets.size !== ticketIds.length) reasons.push(`티켓 ID가 겹친다(${ticketIds.length - uniqueTickets.size}건)`);
  if (run?.pageReloaded) reasons.push('측정 중 페이지를 새로고침했다');
  if ((run?.unknownPaths ?? 0) > 0) reasons.push(`예상 밖 API 경로 ${run.unknownPaths}건`);
  if (run?.transitionAtScan !== K10.transitionAt) reasons.push(`전환 시각 ${run?.transitionAtScan ?? '없음'}번째 ≠ ${K10.transitionAt}번째`);
  if (run?.reconnectAtScan !== K10.transitionScans + 1) reasons.push(`복구 시각 ${run?.reconnectAtScan ?? '없음'}번째 ≠ ${K10.transitionScans + 1}번째`);

  const net = run?.networkEvidence;
  const expectedOfflineScans = K10.transitionScans - K10.transitionAt + 1;
  if (!net || net.observed !== 'offline') {
    reasons.push('실제 오프라인 단절 증거가 없다');
  } else {
    if (net.before !== 'online' || net.afterReconnect !== 'online') reasons.push('앞뒤 온라인 상태가 계획과 다르다');
    if (net.afterOffline !== 'offline' || net.beforeReconnect !== 'offline') reasons.push('끊긴 구간의 네트워크 상태가 offline이 아니다');
    if (net.offlineScans !== expectedOfflineScans) reasons.push(`오프라인 판정 ${net.offlineScans ?? 0}/${expectedOfflineScans}건`);
    if ((net.offlineScansWithOnlineTrue ?? 0) > 0) reasons.push(`오프라인인데 navigator.onLine이 true인 판정 ${net.offlineScansWithOnlineTrue}건`);
    if (!(net.queueBeforeReconnect > 0)) reasons.push(`다시 연결하기 전 스캔 큐 ${net.queueBeforeReconnect ?? 0}건: 끊긴 동안 쌓이지 않았다`);
    if (Number.isFinite(net.offlineScans) && !(net.queueBeforeReconnect >= net.offlineScans)) reasons.push(`다시 연결하기 전 큐 ${net.queueBeforeReconnect ?? 0}건 < 오프라인 판정 ${net.offlineScans}건`);
    if (net.apiReachableOffline !== false) reasons.push('끊긴 동안 가짜 API에 닿았다');
    if (net.apiReachableBefore !== true || net.apiReachableAfter !== true) reasons.push('온라인 구간에서 가짜 API에 닿지 못했다');
  }

  const stats = run?.intervalStats ?? intervalStatsOf(scans, { previousPresentedAtMs: run?.warmupLastPresentedAtMs });
  const targetMs = stats?.targetMs ?? K10.intervalMs;
  const toleranceMs = stats?.toleranceMs ?? K10.intervalToleranceMs;
  const maxIntervalMs = stats?.maxMs ?? K10.intervalMaxMs;
  if (!stats || !Number.isFinite(stats.medianMs)) {
    reasons.push('QR 간격 통계가 없다');
  } else {
    if (!(stats.medianMs >= targetMs - toleranceMs && stats.medianMs <= targetMs + toleranceMs)) {
      reasons.push(`간격 중앙값 ${stats.medianMs.toFixed(0)}ms가 ${targetMs}±${toleranceMs}ms 밖이다`);
    }
    if (stats.overruns > 0) reasons.push(`2초+${toleranceMs}ms를 넘긴 간격 ${stats.overruns}건`);
    if (!(stats.maxIntervalMs <= maxIntervalMs)) reasons.push(`최대 간격 ${stats.maxIntervalMs?.toFixed?.(0) ?? '없음'}ms > ${maxIntervalMs}ms`);
  }

  const windows = run?.transitionWindows ?? transitionWindowIndexes();
  const inTransition = (s) => windows.some(([a, b]) => s?.index >= a && s?.index <= b);
  // 예열 10건은 scans 밖이다. 측정된 표본을 예열로 빼지 않는다(RV059-08).
  // 평소 p95는 전환 창 밖의 온라인 구간에서 낸다. 전환 창의 표본은 아래 최댓값으로 따로 본다.
  const normalLatencies = scans
    .filter((s) => s?.phase === 'online' && !inTransition(s))
    .map(latencyOf)
    .filter((v) => v !== undefined);
  const normalP95 = percentile(normalLatencies, 0.95);
  if (!Number.isFinite(normalP95)) reasons.push('평소 p95를 낼 온라인 표본이 없다');
  else if (!(normalP95 <= passMs)) reasons.push(`평소 p95 ${normalP95.toFixed(1)}ms > ${passMs}ms`);

  const inWindows = scans.filter(inTransition);
  const transitionLatencies = inWindows.map(latencyOf).filter((v) => v !== undefined);
  const transitionMax = transitionLatencies.length > 0 ? Math.max(...transitionLatencies) : undefined;
  if (!Number.isFinite(transitionMax)) reasons.push('전환 앞뒤 표본이 없다');
  else if (!(transitionMax <= passMs)) reasons.push(`전환 앞뒤 최대 ${transitionMax.toFixed(1)}ms > ${passMs}ms`);

  const stopped = stoppedTimeMs(scans, { stoppedAfterMs, scanTimeoutMs });
  if (stopped > 0) reasons.push(`멈춘 시간 ${stopped.toFixed(0)}ms > 0`);

  if (run?.queueAfter !== 0) reasons.push(`스캔 큐 ${run?.queueAfter ?? '없음'}건이 남았다`);

  const uploaded = Array.isArray(run?.uploadedIds) ? run.uploadedIds : undefined;
  const expectedUploaded = Array.isArray(run?.expectedUploadedIds) ? run.expectedUploadedIds : undefined;
  if (uploaded && expectedUploaded) {
    const set = new Set(uploaded);
    const missingUploads = expectedUploaded.filter((id) => !set.has(id));
    if (missingUploads.length > 0) reasons.push(`올리지 못한 기록 ${missingUploads.length}건`);
    if (uploaded.length !== expectedUploaded.length) reasons.push(`올린 기록 ${uploaded.length}/${expectedUploaded.length}건`);
  }
  if (uploaded) {
    const set = new Set(uploaded);
    if (uploaded.length !== set.size) reasons.push(`같은 기록을 두 번 올렸다(${uploaded.length - set.size}건)`);
  }
  if (Number.isFinite(run?.expectedUploadCount) && run?.uploadedCount !== run.expectedUploadCount) {
    reasons.push(`올린 기록 ${run?.uploadedCount ?? 0}/${run.expectedUploadCount}건`);
  }

  return {
    pass: reasons.length === 0,
    reasons,
    metrics: {
      scans: scans.length,
      expectedScans,
      missingCount: missing.length,
      errorCount: errors.length,
      normalP95Ms: normalP95,
      transitionMaxMs: transitionMax,
      stoppedMs: stopped,
      queueAfter: run?.queueAfter,
      intervalMedianMs: stats?.medianMs,
      intervalMaxMs: stats?.maxIntervalMs,
      intervalOverruns: stats?.overruns,
      offlineScans: net?.offlineScans,
      queueBeforeReconnect: net?.queueBeforeReconnect,
    },
  };
}

/**
 * O-T41 한 실행의 유효성. 실행 길이·사람 수·결과·네트워크·새로고침·호스트 포화를 본다.
 * `run`은 `{windowMs, verdicts, nonPass, missing, tickets, network, expectedNetwork, pageReloaded, hostCpuPercent}`다.
 */
export function laneRunValidity(run, opts = {}) {
  const windowMs = opts.windowMs ?? K10.laneWindowMs;
  const people = opts.people ?? K10.lanePeople;
  const toleranceMs = opts.toleranceMs ?? 5_000;
  const reasons = [];
  if (!(Math.abs((run?.windowMs ?? 0) - windowMs) <= toleranceMs)) reasons.push(`창 ${run?.windowMs ?? 0}ms가 ${windowMs}ms ±${toleranceMs}ms 밖이다`);
  if (!(run?.verdicts > 0)) reasons.push('판정이 0건이다');
  if (!Number.isFinite(run?.perMinute) || !(run.perMinute > 0)) reasons.push('분당 통과 인원이 없다');
  if ((run?.nonPass ?? 0) > 0) reasons.push(`정상 티켓인데 PASS가 아닌 판정 ${run.nonPass}건`);
  if ((run?.missing ?? 0) > 0) reasons.push(`결과 없음 ${run.missing}건`);
  if ((run?.duplicateTickets ?? 0) > 0) reasons.push(`같은 티켓을 두 번 판정했다(${run.duplicateTickets}건)`);
  if ((run?.unknownPaths ?? 0) > 0) reasons.push(`예상 밖 API 경로 ${run.unknownPaths}건`);
  const seen = new Set(Array.isArray(run?.roles) ? run.roles : Array.isArray(run?.tickets) ? run.tickets : []);
  if (seen.size < people) reasons.push(`사람 ${seen.size}/${people}명만 나왔다`);
  if (run?.pageReloaded) reasons.push('측정 중 페이지를 새로고침했다');
  const evidence = run?.networkEvidence;
  if (!evidence) reasons.push('네트워크 증거가 없다');
  else if (run?.expectedNetwork === 'offline') {
    if (!(evidence.offlineSamples > 0)) reasons.push('오프라인 표본이 없다');
    if ((evidence.onlineSamples ?? 0) > 0) reasons.push(`오프라인 실행인데 온라인 표본 ${evidence.onlineSamples}건`);
    if (evidence.apiReachableAtStart !== false) reasons.push('끊긴 채 시작하지 않았다(가짜 API에 닿았다)');
    if (!(evidence.queueDrainCount >= run.verdicts)) reasons.push(`다시 연결하기 전 큐 ${evidence.queueDrainCount ?? 0}건 < 판정 ${run.verdicts}건`);
  } else if (run?.expectedNetwork === 'online') {
    if ((evidence.offlineSamples ?? 0) > 0) reasons.push(`온라인 실행인데 오프라인 표본 ${evidence.offlineSamples}건`);
    if (evidence.apiReachableAtStart !== true) reasons.push('온라인인데 가짜 API에 닿지 못했다');
  }
  if (run?.network !== run?.expectedNetwork) reasons.push(`네트워크 ${run?.network ?? '없음'} ≠ 계획 ${run?.expectedNetwork ?? '없음'}`);
  if (Number.isFinite(run?.hostCpuPercent) && run.hostCpuPercent > 80) reasons.push(`호스트 CPU ${run.hostCpuPercent}% > 80%`);
  return { valid: reasons.length === 0, reasons };
}

/**
 * O-T41 판정. 유효한 온라인·오프라인 각 3회의 분당 통과 인원 중앙값을 견준다.
 * 통과: 오프라인 × 100 ≥ 온라인 × 90.
 */
export function judgeLane({ onlineRuns = [], offlineRuns = [] } = {}, opts = {}) {
  const thresholdPercent = opts.thresholdPercent ?? K10.laneRatioPercent;
  const need = opts.runs ?? 3;
  const reasons = [];
  const online = onlineRuns.filter((r) => r?.valid);
  const offline = offlineRuns.filter((r) => r?.valid);
  if (online.length < need) reasons.push(`유효한 온라인 실행 ${online.length}/${need}`);
  if (offline.length < need) reasons.push(`유효한 오프라인 실행 ${offline.length}/${need}`);

  const onlineMedian = median(online.map((r) => r.perMinute));
  const offlineMedian = median(offline.map((r) => r.perMinute));
  if (!Number.isFinite(onlineMedian) || !(onlineMedian > 0)) reasons.push('온라인 분당 통과 인원 중앙값이 없다');
  else if (!Number.isFinite(offlineMedian)) reasons.push('오프라인 분당 통과 인원 중앙값이 없다');
  else if (!meetsRatio(offlineMedian, onlineMedian, thresholdPercent)) {
    reasons.push(`오프라인 ${offlineMedian.toFixed(2)}/분 ÷ 온라인 ${onlineMedian.toFixed(2)}/분 = ${ratioPercent(offlineMedian, onlineMedian).toFixed(1)}% < ${thresholdPercent}%`);
  }

  for (const r of [...onlineRuns, ...offlineRuns]) {
    if (r?.perMinute !== undefined && !Number.isFinite(r.perMinute)) reasons.push(`${r?.condition ?? '?'} r${r?.run ?? '?'}: 분당 통과 인원이 수가 아니다`);
    if ((r?.nonPass ?? 0) > 0) reasons.push(`${r?.condition ?? '?'} r${r?.run ?? '?'}: PASS가 아닌 판정 ${r.nonPass}건`);
    if ((r?.missing ?? 0) > 0) reasons.push(`${r?.condition ?? '?'} r${r?.run ?? '?'}: 결과 없음 ${r.missing}건`);
  }

  return {
    pass: reasons.length === 0,
    reasons,
    metrics: {
      onlineRuns: online.length,
      offlineRuns: offline.length,
      onlineMedian,
      offlineMedian,
      ratioPercent: ratioPercent(offlineMedian, onlineMedian),
      thresholdPercent,
    },
  };
}

// ---------------------------------------------------------------------------
// F-05-9-t1 — 2초 고정 일정 하네스의 순수 함수(계획 docs/review/plans/F-05-9-t1.md §2·§3.1).
// 판정 함수(judgeTransition·intervalStatsOf·stoppedTimeMs)와 K10 값은 바꾸지 않는다.
// 아래 함수의 값은 하네스 기록·보고와 하네스 자체 무효에만 쓰고 O-T40 판정에는 쓰지 않는다.
// ---------------------------------------------------------------------------

/**
 * 2초 고정 일정(§2.1). 칸 번호 `slot`(0부터)마다 첫 QR 기준 절대 시각 `t0Ms + slot × intervalMs`.
 * 더해 가지 않고 곱으로 내므로 부동소수 오차도, 한 칸의 늦음도 다음 칸으로 옮겨 가지 않는다.
 * @param {{ t0Ms: number, count: number, intervalMs?: number }} o 시각은 페이지 시계(performance.now()) ms
 * @returns {{ slot: number, scheduledAtMs: number }[]}
 */
export function scheduleOf({ t0Ms, count, intervalMs = K10.intervalMs } = {}) {
  if (!Number.isFinite(t0Ms)) throw new Error(`t0Ms는 유한수여야 한다: ${t0Ms}`);
  if (!Number.isInteger(count) || count < 1) throw new Error(`count는 1 이상의 정수여야 한다: ${count}`);
  if (!Number.isFinite(intervalMs) || intervalMs <= 0) throw new Error(`intervalMs는 0보다 큰 유한수여야 한다: ${intervalMs}`);
  return Array.from({ length: count }, (_, slot) => ({ slot, scheduledAtMs: t0Ms + slot * intervalMs }));
}

/**
 * 티켓마다 다른 좌석 표시(§2.4). 네 자리로 채운 번호를 담아 모든 표시의 길이가 같으므로,
 * 서로 다른 번호의 표시는 서로의 일부가 되지 않는다(1번과 11번 등). 통과 화면이 좌석 표시를 보이므로
 * 판정 화면 글로 어느 티켓의 판정인지 가른다.
 * @param {number} index 1~9999 정수
 */
export function seatLabelOf(index) {
  if (!Number.isInteger(index) || index < 1 || index > 9_999) throw new Error(`index는 1~9999 정수여야 한다: ${index}`);
  return `K10-${String(index).padStart(4, '0')}`;
}

/** 아직 사라지지 않은 판정 화면 줄은 끝이 없다. */
function clearedAtOf(screen) {
  return Number.isFinite(screen?.clearedAtMs) ? screen.clearedAtMs : Number.POSITIVE_INFINITY;
}

/**
 * 판정 화면 줄을 티켓에 잇는다(§2.4). 줄의 `text`에 든 좌석 표시가 정확히 하나면 그 티켓의 판정 화면이고,
 * 같은 티켓이 여러 줄이면 가장 이른 `shownAtMs`를 쓴다. 표시가 없거나(거부·다시 찍기) 둘 이상이면
 * 잇지 못한 줄로 그 번호(0부터)를 `unattributed`에 남긴다.
 * @param {{ shownAtMs: number, clearedAtMs?: number, text: string }[]} screens
 * @param {Map<string, string>} labels 티켓 ID → 좌석 표시
 * @returns {{ verdictAt: Map<string, number>, unattributed: number[] }}
 */
export function attributeScreens(screens, labels) {
  const entries = labels instanceof Map ? [...labels] : [];
  const verdictAt = new Map();
  const unattributed = [];
  (Array.isArray(screens) ? screens : []).forEach((screen, i) => {
    const text = typeof screen?.text === 'string' ? screen.text : '';
    const owners = entries.filter(([, label]) => typeof label === 'string' && label.length > 0 && text.includes(label));
    if (owners.length !== 1 || !Number.isFinite(screen?.shownAtMs)) {
      unattributed.push(i);
      return;
    }
    const [ticketId] = owners[0];
    const earlier = verdictAt.get(ticketId);
    if (earlier === undefined || screen.shownAtMs < earlier) verdictAt.set(ticketId, screen.shownAtMs);
  });
  return { verdictAt, unattributed };
}

/**
 * 줄 맨 앞 QR 하나를 꺼낸다(§2.2). 앞에서부터 댄 지 `timeoutMs`를 넘긴(`nowMs - presentedAtMs > timeoutMs`) QR은
 * `expired`로 빼고, 남은 맨 앞을 `item`(없으면 undefined), 나머지를 `rest`로 준다. 입력 배열은 바꾸지 않는다.
 * 이 함수의 글(toString)을 판정 Worker 앞 스크립트에 그대로 넣는다(fixture.mjs installFakeDetector).
 * 그래서 몸통은 바깥 이름을 쓰지 않는다. 기본값의 K10은 상한을 빼고 부를 때만 읽히므로, Worker 쪽은 상한을 늘 넘긴다.
 * @param {{ ticketId: string, raw: string, presentedAtMs: number }[]} line 시각은 절대 ms(timeOrigin + now)
 * @param {number} nowMs 절대 ms
 * @param {number} [timeoutMs]
 * @returns {{ item: object|undefined, expired: object[], rest: object[] }}
 */
export function takeFromLine(line, nowMs, timeoutMs = K10.scanTimeoutMs) {
  const queue = Array.isArray(line) ? line : [];
  const expired = [];
  let i = 0;
  while (i < queue.length && nowMs - queue[i].presentedAtMs > timeoutMs) {
    expired.push(queue[i]);
    i += 1;
  }
  const item = i < queue.length ? queue[i] : undefined;
  const rest = item === undefined ? [] : queue.slice(i + 1);
  return { item, expired, rest };
}

/**
 * 한 건의 지연을 화면 대기·읽기 틱·판정으로 나눈다(§2.5 '나눔 규칙').
 * - `overlapped`: 댄 순간이 어떤 판정 화면 줄의 [shownAtMs, clearedAtMs) 안(닫히지 않은 줄은 끝없음)인가.
 * - `readyAtMs`: (presentedAtMs, decodedAtMs] 안에서 사라진 판정 화면 줄의 clearedAtMs 가운데 가장 늦은 값, 없으면 presentedAtMs.
 * - screenWaitMs = readyAtMs - presentedAtMs, tickWaitMs = decodedAtMs - readyAtMs, judgeMs = verdictAtMs - decodedAtMs.
 * 읽히지 않은 건은 네 칸이 모두 비고, 판정 화면이 없는 건은 judgeMs만 빈다(0은 '없음'이다).
 */
export function waitPartsOf(scan, screens) {
  const rows = Array.isArray(screens) ? screens : [];
  const presentedAtMs = scan?.presentedAtMs;
  const overlapped = Number.isFinite(presentedAtMs) && rows.some((s) => Number.isFinite(s?.shownAtMs) && s.shownAtMs <= presentedAtMs && presentedAtMs < clearedAtOf(s));
  const decodedAtMs = scan?.decodedAtMs;
  if (!Number.isFinite(presentedAtMs) || !(presentedAtMs > 0) || !Number.isFinite(decodedAtMs) || !(decodedAtMs > 0)) {
    return { overlapped, readyAtMs: undefined, screenWaitMs: undefined, tickWaitMs: undefined, judgeMs: undefined };
  }
  let readyAtMs = presentedAtMs;
  for (const s of rows) {
    const cleared = s?.clearedAtMs;
    if (Number.isFinite(cleared) && cleared > presentedAtMs && cleared <= decodedAtMs && cleared > readyAtMs) readyAtMs = cleared;
  }
  const verdictAtMs = scan?.verdictAtMs;
  return {
    overlapped,
    readyAtMs,
    screenWaitMs: readyAtMs - presentedAtMs,
    tickWaitMs: decodedAtMs - readyAtMs,
    judgeMs: Number.isFinite(verdictAtMs) && verdictAtMs > 0 ? verdictAtMs - decodedAtMs : undefined,
  };
}

/** 값 묶음의 중앙값·p95·최댓값. 빈 칸은 빼고, 값이 없으면 셋 다 undefined. */
function spreadOf(values) {
  const list = numbers(values);
  return { median: median(list), p95: percentile(list, 0.95), max: list.length > 0 ? Math.max(...list) : undefined };
}

/**
 * 한 건 시간 나눔 보고(§2.5 `breakdown`). 보고용이고 O-T40 판정에는 쓰지 않는다.
 * @returns {{ count: number, overlapped: number, withdrawn: number, maxLineLength: number|undefined,
 *   screenWaitMs: {median, p95, max}, tickWaitMs: {median, p95, max}, judgeMs: {median, p95, max} }}
 */
export function cycleBreakdownOf(scans) {
  const list = Array.isArray(scans) ? scans : [];
  const lineLengths = numbers(list.map((s) => s?.lineLength));
  return {
    count: list.length,
    overlapped: list.filter((s) => s?.overlapped === true).length,
    withdrawn: list.filter((s) => s?.withdrawn === true).length,
    maxLineLength: lineLengths.length > 0 ? Math.max(...lineLengths) : undefined,
    screenWaitMs: spreadOf(list.map((s) => s?.screenWaitMs)),
    tickWaitMs: spreadOf(list.map((s) => s?.tickWaitMs)),
    judgeMs: spreadOf(list.map((s) => s?.judgeMs)),
  };
}

/**
 * 하네스 자체 무효의 까닭(§2.6). 하네스가 틀려서 생긴 값을 제품 탓으로 세지 않기 위해서다.
 * 줄이 쌓여 생긴 결과 없음·멈춘 시간·150ms 초과는 여기서 내지 않는다(판정 함수가 실패로 낸다).
 * @param {{ scans?: {lateMs?: number}[], unattributedScreens?: number,
 *   worker?: { created: number, decoded: number, judgeRequests: number }, workerCreatedAtStart?: number }} run
 * @returns {string[]}
 */
export function harnessValidity(run, { toleranceMs = K10.intervalToleranceMs } = {}) {
  const reasons = [];
  const scans = Array.isArray(run?.scans) ? run.scans : [];
  const late = scans.filter((s) => Number.isFinite(s?.lateMs) && s.lateMs > toleranceMs).length;
  if (late > 0) reasons.push(`일정보다 늦게 댄 QR ${late}건(목표보다 ${toleranceMs}ms 넘게 늦음)`);
  const unattributed = run?.unattributedScreens ?? 0;
  if (unattributed > 0) reasons.push(`판정 화면을 티켓에 잇지 못했다 ${unattributed}줄`);
  const worker = run?.worker;
  if (!worker || !(worker.created > 0) || !(worker.decoded > 0)) {
    reasons.push('가짜 디코더가 판정 Worker에 닿지 않았다');
  }
  if (worker && Number.isFinite(run?.workerCreatedAtStart) && worker.created !== run.workerCreatedAtStart) {
    reasons.push(`측정 중 판정 Worker가 바뀌었다(처음 ${run.workerCreatedAtStart}개 → 끝 ${worker.created}개)`);
  }
  if (worker && worker.judgeRequests !== worker.decoded) {
    reasons.push(`읽은 QR이 제품 판정에 가지 않았다(읽음 ${worker.decoded ?? 0}건, 판정 요청 ${worker.judgeRequests ?? 0}건)`);
  }
  return reasons;
}

// ---------------------------------------------------------------------------
// F-05-9-t2 — O-T40 실행 JSON의 queueReports 계측(계획 docs/review/plans/F-08-tooling-2026-12-11.md §4.1).
// 대역 API가 `PUT /v1/scanner/queue-reports/{eventId}`로 기록한 보고(`{eventId, pendingUploads, at}`)를
// 회차별 수로 요약한다. 이 값은 증거이지 O-T40 판정 조건이 아니다(judgeTransition·unknownPaths 규칙을 바꾸지 않는다).
// ---------------------------------------------------------------------------

/**
 * 실행 JSON의 queueReports 기록을 세고, 보고마다의 pendingUploads와 마지막 값을 낸다.
 * 기록이 없거나(null·undefined·빈 배열·없는 칸) 던지지 않고 count 0·빈 배열·null을 낸다.
 * 원문 배열은 바꾸지 않는다.
 * @param {{ queueReports?: { pendingUploads?: number }[] | null } | undefined} run O-T40 회차 JSON
 * @returns {{ count: number, pendingUploads: (number|null)[], lastPendingUploads: number|null }}
 */
export function queueReportSummaryOf(run) {
  const reports = Array.isArray(run?.queueReports) ? run.queueReports : [];
  const pendingUploads = reports.map((r) => (
    typeof r?.pendingUploads === 'number' && Number.isFinite(r.pendingUploads) ? r.pendingUploads : null
  ));
  return {
    count: reports.length,
    pendingUploads,
    lastPendingUploads: pendingUploads.length > 0 ? pendingUploads[pendingUploads.length - 1] : null,
  };
}
