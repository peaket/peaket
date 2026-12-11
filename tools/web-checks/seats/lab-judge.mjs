// 좌석맵 랩 회차 판정(F-08-1, docs/frontend.md FE-T10, docs/verification.md §3.10 K5).
// seats/lab.spec.mjs가 브라우저에서 모은 회차를 이 파일이 걸러 요약한다. p75·FE-T10 판정은 lib/vitals.mjs가 한다.
// 무효 회차(좌석 수·모드·계측 상태·표본 없음)를 통과로 세지 않고, 20회를 못 채우면 '잠정'이다.
// CPU 4배 느리게 하기는 메인 스레드에만 걸리고 Worker에는 걸리지 않는다(2026-11-04 PoC 확인).
// 그래서 Worker 스레드 몫은 메인 몫 + 배수 × Worker 몫으로 보수적으로 어림하고, 원값과 섞지 않는다(seatmap/judge.mjs와 같은 규칙).
// 망 흉내를 켠 회차는 좌석맵 파일이 압축되어 왔다는 전송 기록이 있어야 유효다(운영은 CDN이 압축해 보낸다. F-08-1-net 계획 §2.6).
// 미리 받은 캐시(warm) 회차는 잰 구간에 데운 자원이 다시 닿지 않아야 유효다(F-08-1-preload 계획 §5.5, ADR-0446).
// 캐시 칸이 없는 옛 기록과 cold는 예전 규칙 그대로다(옛 결과 파일을 다시 판정해도 뜻이 바뀌지 않는다).
import { aggregateRuns, labVerdict } from '../lib/vitals.mjs';

/** 5만 석(정본 K5·FE-T10의 규모) */
export const SEATS = 50_000;
/** seats/layout.mjs의 구역 25개 */
export const SECTIONS = 25;

const finite = (v) => typeof v === 'number' && Number.isFinite(v);

/**
 * 회차 하나가 판정에 쓸 수 있는지. 쓸 수 있으면 null, 아니면 까닭.
 * @param {object | null} run
 */
export function invalidReason(run) {
  if (!run || typeof run !== 'object') return '회차 기록이 없다';
  if (run.seats !== SEATS) return `좌석 수 ${run.seats} ≠ ${SEATS.toLocaleString('en-US')}`;
  if (run.sectionCount !== SECTIONS) return `구역 수 ${run.sectionCount} ≠ ${SECTIONS}`;
  if (run.mode !== 'worker' && run.mode !== 'main-thread') return `모드 ${run.mode}를 모른다`;
  if (run.expectedMode && run.mode !== run.expectedMode) return `모드 ${run.mode} ≠ 기대 ${run.expectedMode}`;
  if (!finite(run.firstPaintMs) || run.firstPaintMs <= 0) return '첫 그림 시각이 없다';
  if (!Array.isArray(run.longTasks)) return '긴 작업 기록이 없다';
  if (!finite(run.messageP95Ms) || run.messageP95Ms < 0) return '메시지 p95가 없다';
  if (!run.clicks || !Number.isInteger(run.clicks.hits) || run.clicks.hits < 1) return '조작이 좌석을 맞히지 못했다';
  const v = run.vitals;
  if (!v || v.status !== 'ready') return `계측 상태 ${v?.status ?? '없음'}`;
  // INP는 16ms 이상 사건만 표본이 된다(Event Timing). 누른 좌석이 있는데 표본이 0이면 모두 16ms 미만이라 0으로 적는다
  const fastNoSample = !finite(v.inpMs) && v.interactions === 0 && run.clicks && run.clicks.hits > 0;
  if (!finite(v.inpMs) && !fastNoSample) return 'INP 표본이 없다';
  if (!finite(v.lcpMs) || v.lcpMs < 0) return 'LCP 표본이 없다';
  if (!finite(v.cls) || v.cls < 0) return 'CLS 표본이 없다';
  // 캐시 조건(F-08-1-preload 계획 §5.5). 기존 규칙 뒤에 온다. 칸이 없는 옛 기록은 cold로 본다
  const cache = run.cache ?? 'cold';
  if (cache !== 'warm' && cache !== 'cold') return `캐시 조건 ${run.cache}을 모른다(PEAKET_LAB_CACHE는 warm 또는 cold다)`;
  if (cache === 'warm') {
    const warm = run.warm;
    if (!warm || warm.complete !== true) return `미리 받기 기록이 없거나 불완전하다(미리 받기를 마친 warm 회차만 판정에 쓴다${warm?.reason ? `: ${warm.reason}` : ''})`;
    if (Array.isArray(run.refetchedWarm) && run.refetchedWarm.length > 0) return `데운 자산을 망에서 다시 받았다: ${run.refetchedWarm.join(', ')}`;
  }
  // 망 흉내를 켠 회차만 전송을 판정에 쓴다(끈 회차·network가 없는 옛 기록은 지금과 같다). F-08-1-net 계획 §2.6 '무효 규칙'
  if (run.network === true) {
    // warm 회차는 잰 구간에 좌석맵 파일이 없는 것이 정상이라, 미리 받기 기록의 압축과 데운 좌석맵의 재전송을 본다
    if (cache === 'warm') {
      if (run.warm.layout === 'identity') return '망 흉내에서 미리 받은 좌석맵 파일이 압축 없이 왔다(운영은 CDN이 br·gzip으로 보낸다)';
      const again = run.transfer?.layout;
      if (again && typeof again === 'object') return '데운 좌석맵 파일을 망에서 다시 받았다(immutable 캐시가 적중하지 않았다)';
      return null;
    }
    const layout = run.transfer?.layout;
    if (!layout || typeof layout !== 'object') return '전송 기록이 없다(망 흉내 회차에 좌석맵 파일 전송 줄이 없다. 압축을 기록하지 않는 낡은 서버일 수 있다)';
    if (layout.encoding === 'identity') return '망 흉내에서 좌석맵 파일이 압축 없이 왔다(운영은 CDN이 br·gzip으로 보낸다)';
    if (layout.encoding !== 'br' && layout.encoding !== 'gzip') return `좌석맵 파일 전송 인코딩 ${layout.encoding}을 모른다`;
  }
  return null;
}

const ENCODINGS = ['br', 'gzip', 'identity'];
const isTransfer = (e) =>
  e !== null &&
  typeof e === 'object' &&
  (e.kind === 'layout' || e.kind === 'asset') &&
  ENCODINGS.includes(e.encoding) &&
  finite(e.bytes) &&
  e.bytes >= 0 &&
  finite(e.rawBytes) &&
  e.rawBytes >= 0;

/**
 * 회차 하나의 전송 줄(seats/server.mjs /__seats/log의 transfers 가운데 그 회차 몫)을 모은다(F-08-1-net 계획 §3.1).
 * 좌석맵 파일이 여러 번이면 마지막 줄을 쓰고, 정적 자원은 합한다. 모르는 kind·깨진 줄은 버린다.
 * @param {object[]} entries
 */
export function transferOf(entries) {
  let layout = null;
  const assets = { count: 0, bytes: 0, rawBytes: 0, encodings: { br: 0, gzip: 0, identity: 0 } };
  for (const e of Array.isArray(entries) ? entries : []) {
    if (!isTransfer(e)) continue;
    if (e.kind === 'layout') {
      layout = { encoding: e.encoding, bytes: e.bytes, rawBytes: e.rawBytes };
      continue;
    }
    assets.count++;
    assets.bytes += e.bytes;
    assets.rawBytes += e.rawBytes;
    assets.encodings[e.encoding]++;
  }
  return { layout, assets };
}

const isList = (e) => e !== null && typeof e === 'object' && e.kind === 'list';

/**
 * 미리 받기 창의 전송 줄에서 목록·좌석맵 파일·목록의 자산이 모두 받아졌는지 본다(F-08-1-preload 계획 §5.5).
 * 목록이 없거나(`list`), 브라우저가 받은 목록이 서버 목록과 다르면(`listOk:false`), 좌석맵 파일이 없거나,
 * 목록의 자산이 빠지면 무효다. 망 흉내 회차에서 좌석맵이 압축 없이 오면 운영(CDN)과 달라 무효다.
 * 깨진 줄·모르는 kind는 버리고, `null`·비배열 기록은 빈 기록으로 본다.
 * @param {object[] | null} entries 미리 받기 창의 전송 줄
 * @param {string[]} assets 서버가 낸 목록
 * @param {{network?: boolean, listOk?: boolean}} [o]
 * @returns {{complete: boolean, reason?: string, list: boolean, layout: string | null, assets: {expected: string[], fetched: string[], missing: string[]}}}
 */
export function warmOf(entries, assets, { network = false, listOk = true } = {}) {
  const expected = Array.isArray(assets) ? assets.filter((a) => typeof a === 'string') : [];
  const lines = (Array.isArray(entries) ? entries : []).filter((e) => e !== null && typeof e === 'object');
  const list = lines.some(isList);
  let layout = null;
  const fetchedKeys = new Set();
  for (const e of lines) {
    if (!isTransfer(e)) continue;
    if (e.kind === 'layout') {
      layout = e.encoding;
      continue;
    }
    if (typeof e.key === 'string') fetchedKeys.add(e.key);
  }
  const fetched = expected.filter((a) => fetchedKeys.has(a));
  const missing = expected.filter((a) => !fetchedKeys.has(a));
  const result = { complete: false, list, layout, assets: { expected, fetched, missing } };
  if (!list) return { ...result, reason: '미리 받기 목록을 받지 않았다' };
  if (listOk === false) return { ...result, reason: '브라우저가 받은 미리 받기 목록이 서버가 낸 목록과 다르다' };
  if (!layout) return { ...result, reason: '미리 받기에서 좌석맵 파일을 받지 않았다' };
  if (missing.length > 0) return { ...result, reason: `미리 받기에서 자산 ${missing.length}개를 받지 못했다: ${missing.join(', ')}` };
  if (network === true && layout === 'identity') return { ...result, reason: '미리 받기에서 좌석맵 파일이 압축 없이 왔다(운영은 CDN이 br·gzip으로 보낸다)' };
  return { ...result, complete: true };
}

/**
 * 잰 구간의 전송 줄 가운데 데운 목록의 자산을 다시 받은 열쇠를 낸다(F-08-1-preload 계획 §5.5).
 * 좌석맵 파일은 목록에 없으므로 여기서 보지 않고 `run.transfer.layout`이 본다. 같은 열쇠는 한 번만 낸다.
 * @param {object[] | null} entries 잰 구간의 전송 줄
 * @param {string[] | null} warmedKeys 미리 받은 자산 열쇠
 * @returns {string[]}
 */
export function refetchOf(entries, warmedKeys) {
  const warmed = new Set(Array.isArray(warmedKeys) ? warmedKeys.filter((k) => typeof k === 'string') : []);
  const out = [];
  const seen = new Set();
  for (const e of Array.isArray(entries) ? entries : []) {
    if (e === null || typeof e !== 'object' || e.kind !== 'asset' || typeof e.key !== 'string') continue;
    if (!warmed.has(e.key) || seen.has(e.key)) continue;
    seen.add(e.key);
    out.push(e.key);
  }
  return out;
}

/**
 * 모드의 회차들에서 캐시 조건과 미리 받기 결과를 모은다(F-08-1-preload 계획 §5.6·§5.7).
 * `official`은 조건만 뜻한다: 미리 받은 캐시(warm)이고 망 흉내를 켠 회차다(회차 수는 summarizeMode의 provisional이 본다).
 * 캐시 칸이 없는 옛 기록은 cold다. 섞인 조건·모르는 조건은 조용히 한쪽으로 세지 않고 던진다.
 * @param {object[]} runs
 */
export function preloadSummary(runs) {
  if (!Array.isArray(runs)) throw new TypeError('회차 배열이 아니다');
  const modes = new Set();
  const layout = { br: 0, gzip: 0, identity: 0, none: 0 };
  let list = 0;
  let expected = 0;
  let fetched = 0;
  let official = runs.length > 0;
  for (const r of runs) {
    const cache = r?.cache ?? 'cold';
    if (cache !== 'warm' && cache !== 'cold') throw new Error(`캐시 조건 ${r?.cache}을 모른다(PEAKET_LAB_CACHE는 warm 또는 cold다)`);
    modes.add(cache);
    if (cache !== 'warm') {
      layout.none++;
      continue;
    }
    const warm = r?.warm;
    if (warm?.layout === 'br' || warm?.layout === 'gzip' || warm?.layout === 'identity') layout[warm.layout]++;
    else layout.none++;
    if (warm?.list === true) list++;
    if (Array.isArray(warm?.assets?.expected)) expected += warm.assets.expected.length;
    if (Array.isArray(warm?.assets?.fetched)) fetched += warm.assets.fetched.length;
    if (r?.network !== true) official = false;
  }
  if (modes.size > 1) throw new Error(`캐시 조건이 섞였다(${[...modes].join(', ')})`);
  const cache = [...modes][0] ?? null;
  if (cache !== 'warm') official = false;
  return { cache, official, layout, list, assets: { expected, fetched } };
}

/**
 * 모드 하나의 회차들에서 보고용 전송 요약을 낸다(F-08-1-net 계획 §2.6 '보고'). 좌석맵 파일 줄이 없는 회차는 none으로 센다.
 * 최대 바이트는 회차를 넘어 칸마다 따로 고른 값이다. 잴 회차가 없으면 null.
 * @param {object[]} runs
 */
export function transferSummary(runs) {
  const encodings = { br: 0, gzip: 0, identity: 0, none: 0 };
  const max = (a, b) => (finite(b) ? (a === null ? b : Math.max(a, b)) : a);
  let maxBytes = null;
  let maxRawBytes = null;
  let assetMaxBytes = null;
  let assetMaxRawBytes = null;
  for (const r of Array.isArray(runs) ? runs : []) {
    const layout = r?.transfer?.layout;
    if (layout && ENCODINGS.includes(layout.encoding)) {
      encodings[layout.encoding]++;
      maxBytes = max(maxBytes, layout.bytes);
      maxRawBytes = max(maxRawBytes, layout.rawBytes);
    } else encodings.none++;
    const assets = r?.transfer?.assets;
    if (assets) {
      assetMaxBytes = max(assetMaxBytes, assets.bytes);
      assetMaxRawBytes = max(assetMaxRawBytes, assets.rawBytes);
    }
  }
  return { layout: { encodings, maxBytes, maxRawBytes }, assets: { maxBytes: assetMaxBytes, maxRawBytes: assetMaxRawBytes } };
}

/**
 * 한 모드의 회차들을 요약한다. 힙은 판정 지표 밖에 따로 둔다.
 * @param {object[]} runs
 * @param {{mode: 'worker' | 'main-thread', reps?: number}} o
 */
export function summarizeMode(runs, { mode, reps = 20 }) {
  if (mode !== 'worker' && mode !== 'main-thread') throw new TypeError(`모드 ${mode}를 모른다`);
  if (!Array.isArray(runs)) throw new TypeError('회차 배열이 아니다');
  const prepared = runs.map((r) => {
    const reason = invalidReason({ ...r, expectedMode: r?.expectedMode ?? mode });
    return {
      valid: reason === null,
      reason: reason ?? undefined,
      firstPaintMs: r?.firstPaintMs,
      inpMs: finite(r?.vitals?.inpMs) ? r.vitals.inpMs : r?.vitals?.interactions === 0 && r?.clicks?.hits > 0 ? 0 : null,
      lcpMs: r?.vitals?.lcpMs,
      cls: r?.vitals?.cls,
      longTasks: r?.longTasks,
      loafCount: r?.loafCount,
      messageP95Ms: r?.messageP95Ms,
      heapMB: r?.heapMB,
    };
  });
  // 캐시 조건·미리 받기 결과를 모드 요약에 싣는다(F-08-1-preload 계획 §6.2). 섞인 조건은 여기서 던진다
  const preload = preloadSummary(runs);
  return { ...aggregateRuns(prepared, { reps }), mode, cache: preload.cache, official: preload.official, preload };
}

/** 한 모드의 요약과 FE-T10 판정 */
export function judgeMode(runs, { mode, reps = 20 }) {
  const summary = summarizeMode(runs, { mode, reps });
  return { summary, verdict: labVerdict(summary) };
}

/**
 * Canvas와 Worker를 견준다. 힙 감축률은 보조 숫자이고 판정에 쓰지 않는다(ADR-0096).
 * Worker 첫 그림은 Worker 몫에 CPU 4배가 걸리지 않으므로 이 값만으로 정식 판정하지 않고 PoC 보정값을 함께 본다.
 */
export function compareModes(canvas, worker) {
  const a = canvas?.heapMB?.p75;
  const b = worker?.heapMB?.p75;
  const heapReduction = finite(a) && finite(b) && a > 0 ? Math.round(((a - b) / a) * 10_000) / 10_000 : null;
  return {
    heapReduction,
    secondary: ['heapReduction'],
    note: '힙 감축률은 보조 숫자다(ADR-0096). Worker 첫 그림·풀기 몫에는 CPU 4배가 걸리지 않으므로 PoC judgeK5의 ×4 보정값을 함께 보고, 원값과 섞지 않는다',
  };
}

/** Worker 스레드 몫 보정: 메인 몫 + 배수 × Worker 몫(seatmap/judge.mjs의 stage3와 같은 식) */
export function workerCorrection({ mainMs, workerMs, throttle }) {
  for (const [k, v] of Object.entries({ mainMs, workerMs })) if (!finite(v) || v < 0) throw new TypeError(`${k}는 0 이상의 숫자여야 한다(받은 값 ${v})`);
  if (!finite(throttle) || throttle < 1) throw new TypeError(`배수는 1 이상의 수여야 한다(받은 값 ${throttle})`);
  return Math.round((mainMs + throttle * workerMs) * 100) / 100;
}
