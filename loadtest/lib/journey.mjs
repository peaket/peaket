// F-08-10-tools-2026-12-14(HOT-500, V-T18): 결제 여정 단계 기록과 요약·무효 조건(docs/verification.md §3.9 '발생기 지표와 무효 판정').
// Node 시험과 k6 시나리오가 함께 읽는다. Node 전용 모듈을 가져오지 않는다.
// 응답 본문·토큰·계정 값은 남기지 않는다. 실패 응답의 Problem type 끝 조각만 남긴다.

/** 여정의 차례 */
export const JOURNEY_STEPS = Object.freeze(['preverify', 'entry', 'turn', 'admission', 'session', 'hold', 'order', 'pay_start', 'sim_auth', 'payment', 'confirm']);

/** 단계별 성공 HTTP 상태 */
export const JOURNEY_OK_STATUS = Object.freeze({
  preverify: 201,
  entry: 201,
  turn: 200,
  admission: 200,
  session: 200,
  hold: 201,
  order: 201,
  pay_start: 201,
  sim_auth: 200,
  payment: 202,
  confirm: 200,
});

/** 성공도 한 줄씩 남기는 단계. 나머지는 실패만 남긴다 */
export const JOURNEY_KEEP_OK = Object.freeze(['entry', 'payment', 'confirm']);

/** 여정을 시작한 구간 */
export const JOURNEY_PHASES = Object.freeze(['warm', 'main']);

const STEP_SET = new Set(JOURNEY_STEPS);
const KEEP_OK_SET = new Set(JOURNEY_KEEP_OK);
const PHASE_SET = new Set(JOURNEY_PHASES);
const PERCENTILE_STEPS = new Set(['entry', 'payment', 'confirm']);
const RECORD_KEYS = Object.freeze(['kind', 'step', 'phase', 'startedMs', 'ms', 'status', 'type']);
const TYPE_RE = /^[a-z0-9-]{1,64}$/;
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isNonNegInt = (v) => Number.isSafeInteger(v) && v >= 0;
const isNonNegNum = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const okStatus = (status) => Number.isSafeInteger(status) && status >= 0 && status <= 599;

/** Problem type에서 끝 조각만 남긴다. 없거나 꼴이 틀리면 'none' */
export function normalizeJourneyType(type) {
  if (typeof type !== 'string') return 'none';
  const tail = type.split('/').pop();
  return typeof tail === 'string' && TYPE_RE.test(tail) ? tail : 'none';
}

/**
 * 여정 기록 한 줄을 만든다. 정한 칸만 있어야 하고 값이 틀리면 RangeError.
 * type은 꼴이 틀리면 'none'으로 바꾼다. 응답 본문·토큰·계정 값을 싣지 않는다.
 * @param {{ kind: 'pay_step', step: string, phase: 'warm' | 'main', startedMs: number, ms: number, status: number, type?: unknown }} o
 * @returns {string}
 */
export function stepRecord(o) {
  if (!isObj(o)) throw new RangeError('여정 기록은 객체다');
  const keys = Object.keys(o);
  if (keys.length !== RECORD_KEYS.length || RECORD_KEYS.some((k) => !Object.hasOwn(o, k))) throw new RangeError('여정 기록의 칸이 정한 칸과 다르다');
  if (o.kind !== 'pay_step') throw new RangeError('여정 기록 kind는 pay_step이다');
  if (!STEP_SET.has(o.step)) throw new RangeError('모르는 여정 단계다');
  if (!PHASE_SET.has(o.phase)) throw new RangeError('모르는 여정 구간이다');
  if (!isNonNegInt(o.startedMs)) throw new RangeError('여정 기록 startedMs는 0 이상 정수다');
  if (!isNonNegNum(o.ms)) throw new RangeError('여정 기록 ms는 0 이상 유한한 수다');
  if (!okStatus(o.status)) throw new RangeError('여정 기록 status는 0~599 정수다');
  const type = normalizeJourneyType(o.type);
  return JSON.stringify({ kind: 'pay_step', step: o.step, phase: o.phase, startedMs: o.startedMs, ms: o.ms, status: o.status, type });
}

/** 이미 나온 줄의 엄격한 검사(type도 이미 정리된 꼴이어야 한다) */
function parsePayStep(o) {
  if (!isObj(o)) throw new RangeError('여정 기록은 객체다');
  const keys = Object.keys(o);
  if (keys.length !== RECORD_KEYS.length || RECORD_KEYS.some((k) => !Object.hasOwn(o, k))) throw new RangeError('여정 기록의 칸이 정한 칸과 다르다');
  if (o.kind !== 'pay_step') throw new RangeError('여정 기록 kind는 pay_step이다');
  if (!STEP_SET.has(o.step)) throw new RangeError('모르는 여정 단계다');
  if (!PHASE_SET.has(o.phase)) throw new RangeError('모르는 여정 구간이다');
  if (!isNonNegInt(o.startedMs)) throw new RangeError('여정 기록 startedMs는 0 이상 정수다');
  if (!isNonNegNum(o.ms)) throw new RangeError('여정 기록 ms는 0 이상 유한한 수다');
  if (!okStatus(o.status)) throw new RangeError('여정 기록 status는 0~599 정수다');
  if (typeof o.type !== 'string' || !TYPE_RE.test(o.type)) throw new RangeError('여정 기록 type 꼴이 틀렸다');
  return { kind: 'pay_step', step: o.step, phase: o.phase, startedMs: o.startedMs, ms: o.ms, status: o.status, type: o.type };
}

/**
 * 발생기 콘솔 글에서 여정 기록(pay_step)만 떼고 나머지 글은 그대로 돌려준다.
 * 깨진 줄이나 모르는 단계·구간·이상한 type은 줄 번호와 함께 던진다(줄 내용은 싣지 않는다).
 * @param {string} text
 * @returns {{ rest: string, steps: Array<Record<string, any>> }}
 */
export function splitPaySteps(text) {
  if (typeof text !== 'string') throw new TypeError('발생기 콘솔 글은 문자열이다');
  const rawLines = text.split('\n');
  const restLines = [];
  const steps = [];
  rawLines.forEach((raw, idx) => {
    const line = raw.replace(/\r$/, '');
    if (!line.trim()) {
      restLines.push(raw);
      return;
    }
    let parsed;
    let validJson = true;
    try {
      parsed = JSON.parse(line);
    } catch {
      validJson = false;
    }
    if (!validJson) {
      // 잘린 여정 기록은 다른 줄로 넘기지 않고 여기서 줄 번호와 함께 거부한다
      if (line.includes('"pay_step"')) throw new Error(`발생기 콘솔 ${idx + 1}번째 줄이 여정 기록 JSON이 아니다`);
      restLines.push(raw);
      return;
    }
    if (!isObj(parsed) || parsed.kind !== 'pay_step') {
      restLines.push(raw);
      return;
    }
    try {
      steps.push(parsePayStep(parsed));
    } catch {
      throw new Error(`발생기 콘솔 ${idx + 1}번째 줄: 여정 기록 꼴이 틀렸다`);
    }
  });
  return { rest: restLines.join('\n'), steps };
}

/** k6 요약 지표 이름 */
export function payStepCounterKey(phase, step, ok) {
  return `pay_step_total{phase:${phase},step:${step},ok:${ok}}`;
}

function counterValue(counts, phase, step, ok) {
  const v = counts?.[payStepCounterKey(phase, step, ok)]?.values?.count;
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}

function percentile(sorted, p) {
  if (sorted.length === 0) return null;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1));
  return sorted[idx];
}

/**
 * 여정 기록과 k6 카운터를 합쳐 단계별 시도·성공·실패·백분위, 실패 종류, 먼저 무너진 단계, 본구간 결제 접수 도착률을 낸다.
 * 도착률은 접수(step payment)를 시작한 시각이 [mainStartMs, mainStartMs + mainS*1000) 안인 기록으로 센다.
 * 단계별 수와 firstBroken은 phase가 main인 기록 기준이고, 백분위는 entry·payment·confirm만 낸다.
 * @param {Array<Record<string, any>>} steps
 * @param {Record<string, any>} counts k6 요약의 metrics
 * @param {{ mainS: number, rate?: number, mainStartMs?: number }} o
 */
export function summarizeJourney(steps, counts, o = {}) {
  const list = Array.isArray(steps) ? steps : [];
  const mainRecords = list.filter((r) => isObj(r) && r.phase === 'main' && STEP_SET.has(r.step));
  const stepRows = JOURNEY_STEPS.map((step) => {
    const ok = counterValue(counts, 'main', step, true) ?? 0;
    const failed = counterValue(counts, 'main', step, false) ?? 0;
    let p50Ms = null;
    let p99Ms = null;
    if (PERCENTILE_STEPS.has(step)) {
      const vals = mainRecords
        .filter((r) => r.step === step)
        .map((r) => r.ms)
        .filter(isNonNegNum)
        .sort((a, b) => a - b);
      if (vals.length) {
        p50Ms = percentile(vals, 0.5);
        p99Ms = percentile(vals, 0.99);
      }
    }
    return { step, attempts: ok + failed, ok, failed, p50Ms, p99Ms };
  });

  const failMap = new Map();
  for (const r of mainRecords) {
    if (r.status === JOURNEY_OK_STATUS[r.step]) continue;
    const key = `${r.step}\u0000${r.status}\u0000${r.type}`;
    const cur = failMap.get(key);
    if (cur) cur.count += 1;
    else failMap.set(key, { step: r.step, status: r.status, type: r.type, count: 1 });
  }
  const stepOrder = new Map(JOURNEY_STEPS.map((s, i) => [s, i]));
  const failures = [...failMap.values()].sort(
    (a, b) => b.count - a.count || stepOrder.get(a.step) - stepOrder.get(b.step) || a.status - b.status || String(a.type).localeCompare(String(b.type)),
  );

  let firstBroken = null;
  for (const row of stepRows) {
    // 정확히 1%는 통과, 1%를 넘으면 실패로 본다(정수 비교)
    if (row.attempts > 0 && row.failed * 100 > row.attempts) {
      firstBroken = row.step;
      break;
    }
  }

  const mainS = o.mainS;
  const mainStartMs = o.mainStartMs;
  let accepted = 0;
  if (typeof mainStartMs === 'number' && Number.isFinite(mainStartMs) && typeof mainS === 'number' && mainS > 0) {
    const mainEndMs = mainStartMs + mainS * 1000;
    for (const r of list) {
      if (isObj(r) && r.step === 'payment' && typeof r.startedMs === 'number' && r.startedMs >= mainStartMs && r.startedMs < mainEndMs) accepted += 1;
    }
  }
  const acceptPerS = typeof mainS === 'number' && mainS > 0 ? accepted / mainS : 0;
  const confirmRow = stepRows.find((r) => r.step === 'confirm');
  return { steps: stepRows, failures, firstBroken, acceptPerS, confirmP99Ms: confirmRow?.p99Ms ?? null };
}

const fmtNum = (n) => String(Math.round(n * 1000) / 1000);

/**
 * 무효 조건(docs/verification.md §3.9 '발생기 지표와 무효 판정', 계획 §4 앞 세 조건)의 사유 글 목록.
 * stageCpu를 준 경우에만 CPU 표본을 본다(없거나 null, 값이 null인 파드가 있으면 '서버 CPU 표본 없음').
 * @param {{ steps: Array<Record<string, any>>, counts: Record<string, any>, journey: ReturnType<typeof summarizeJourney>, rate: number, stageCpu?: any }} o
 * @returns {string[]}
 */
export function journeyProblems(o = {}) {
  const { steps, counts, journey, rate } = o;
  const reasons = [];
  const records = Array.isArray(steps) ? steps : [];

  if (records.length === 0) reasons.push('여정 기록이 없다');

  const accept = typeof journey?.acceptPerS === 'number' && Number.isFinite(journey.acceptPerS) ? journey.acceptPerS : 0;
  const planned = typeof rate === 'number' && Number.isFinite(rate) ? rate : 0;
  if (accept < planned * 0.98) reasons.push(`결제 접수 도착률 ${fmtNum(accept)}/s(계획 ${fmtNum(planned)}/s의 98% 미만)`);

  if (records.length > 0) {
    const mainRecs = records.filter((r) => isObj(r) && r.phase === 'main' && STEP_SET.has(r.step));
    let mismatch = false;
    for (const step of JOURNEY_STEPS) {
      const expected = JOURNEY_OK_STATUS[step];
      const recFail = mainRecs.filter((r) => r.step === step && r.status !== expected).length;
      const cFail = counterValue(counts, 'main', step, false);
      if (cFail === undefined || recFail !== cFail) mismatch = true;
      if (KEEP_OK_SET.has(step)) {
        const recOk = mainRecs.filter((r) => r.step === step && r.status === expected).length;
        const cOk = counterValue(counts, 'main', step, true);
        if (cOk === undefined || recOk !== cOk) mismatch = true;
      }
    }
    if (mismatch) reasons.push('여정 기록과 카운터가 다르다');
  }

  if (Object.hasOwn(o, 'stageCpu')) {
    const sc = o.stageCpu;
    const ok =
      isObj(sc) &&
      Object.keys(sc).length > 0 &&
      Object.values(sc).every((v) => isObj(v) && typeof v.cores === 'number' && Number.isFinite(v.cores));
    if (!ok) reasons.push('서버 CPU 표본 없음');
  }
  return reasons;
}
