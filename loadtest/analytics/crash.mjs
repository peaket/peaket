// F-04-8-segv: 하네스 시작 세그폴트(종료 139)를 재시도로 덮지 않고 '도구 결함'으로 가르는 순수 함수.
// 계획: docs/review/plans/F-08-t1-2026-12-11.md §3.1 ③, F-04-8-hot 계획 §7.
// 근거: docs/review/measurements/F-04-8.md §10·§11 — 2026-12-08 07:48·07:53·09:58 KST에 하네스 본체가
//   작업자를 띄운 직후 출력 없이 종료 코드 139로 끝났고, Kafka 관리 클라이언트 20회 재현은 멀쩡했으며 원인은 확인하지 못했다.
//
// 이 파일은 Docker·Kafka를 모른다. 종료 코드 분류·드릴 계획·요약·호스트 문·치명 오류 보고서 깃발만 둔다.
// 세그폴트가 1회라도 재현되면 공식 S4를 하지 않는다. 재시도로 덮지 않는다(retries: 0).

/** POSIX 139(128+SIGSEGV), Windows 0xC0000005(부호 없음 3221225477, 부호 있음 -1073741819) */
const SEGV_CODES = new Set([139, 3221225477, -1073741819, 0xc0000005]);
/** 드릴 한 회차당 실행 순서: 2026-12-08에 실패한 스모크를 먼저, 그다음 hot */
const DRILL_MODES = Object.freeze(['smoke', 'hot']);

/** 종료 코드를 숫자로(래퍼가 '139'·'0xC0000005' 문자열을 보내도 같은 뜻이다). 모르는 값은 null */
function codeNumber(code) {
  if (typeof code === 'number') return Number.isFinite(code) ? code : null;
  if (typeof code !== 'string') return null;
  const t = code.trim().toLowerCase();
  if (t === '') return null;
  if (t.startsWith('0x')) {
    const n = Number.parseInt(t.slice(2), 16);
    return Number.isFinite(n) ? n : null;
  }
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

/** 시그널이 SIGSEGV인가(대소문자 무시) */
function signalIsSegv(signal) {
  return typeof signal === 'string' && signal.trim().toUpperCase() === 'SIGSEGV';
}

/**
 * 세그폴트로 죽었는가. 종료 코드 139·3221225477·-1073741819·0xC0000005 또는 시그널 SIGSEGV다.
 * @param {{ code?: number|string|null, signal?: string|null }} o
 */
export function isSegv({ code, signal } = {}) {
  if (signalIsSegv(signal)) return true;
  const n = codeNumber(code);
  return n !== null && SEGV_CODES.has(n);
}

/**
 * 시작 프로세스의 끝을 가른다: segv·ok·failed·timeout.
 * 시간 초과는 코드가 없어도 timeout이고, 세그폴트가 시간 초과보다 먼저다(죽은 까닭을 덮지 않는다).
 * @param {{ code?: number|string|null, signal?: string|null, timedOut?: boolean }} o
 */
export function classifyStartupExit({ code = null, signal = null, timedOut = false } = {}) {
  if (isSegv({ code, signal })) return { kind: 'segv', code: codeNumber(code) ?? code, signal: signal ?? null };
  if (timedOut === true) return { kind: 'timeout', code: codeNumber(code) ?? code ?? null, signal: signal ?? null };
  if (codeNumber(code) === 0 && !signal) return { kind: 'ok', code: 0, signal: null };
  return { kind: 'failed', code: codeNumber(code) ?? code ?? null, signal: signal ?? null };
}

/**
 * 시작 드릴 계획: 실패한 순서(스모크 → hot)를 reps회, 모두 reps × 2 실행.
 * 회차마다 산출물 폴더와 실행 ID가 다르다(`segv-drill-rNN-smoke|hot`).
 * @param {{ reps?: number, outRoot: string }} o
 */
export function startupDrillPlan({ reps = 10, outRoot } = {}) {
  if (!Number.isInteger(reps) || reps < 1 || reps > 100) throw new RangeError(`드릴 회차는 1~100 정수다: ${reps}`);
  if (typeof outRoot !== 'string' || outRoot === '') throw new RangeError('드릴 산출물 뿌리(outRoot)가 필요하다');
  const root = outRoot.replace(/\/+$/, '');
  const plan = [];
  for (let r = 1; r <= reps; r += 1) {
    const rep = String(r).padStart(2, '0');
    for (const mode of DRILL_MODES) {
      plan.push({ rep: r, mode, runId: `segv-drill-r${rep}-${mode}`, out: `${root}/r${rep}-${mode}` });
    }
  }
  return plan;
}

/**
 * 드릴 요약. 세그폴트가 1회라도 나면 tool-defect이고 공식 S4를 하지 않는다(officialAllowed: false).
 * 다른 시작 실패(종료 1·시간 초과)는 failed로 구분하되 역시 공식 실행을 막는다. 재시도는 0회다.
 * reproduced는 회차(reps) 기준 `n/reps`다(실행 20개 가운데 1개 세그폴트 → `1/10`).
 * @param {{ exit?: { kind?: string } }[]} runs
 */
export function summarizeStartupDrill(runs) {
  const list = Array.isArray(runs) ? runs : [];
  let segv = 0;
  let failed = 0;
  let timeouts = 0;
  for (const r of list) {
    const kind = r?.exit?.kind;
    if (kind === 'segv') segv += 1;
    else if (kind === 'timeout') timeouts += 1;
    else if (kind !== 'ok') failed += 1;
  }
  const reps = Math.ceil(list.length / DRILL_MODES.length);
  const verdict = segv > 0 ? 'tool-defect' : failed + timeouts > 0 ? 'failed' : list.length === 0 ? 'failed' : 'clean';
  return {
    verdict,
    officialAllowed: verdict === 'clean',
    runs: list.length,
    reps,
    segv,
    failed,
    timeouts,
    reproduced: `${segv}/${reps}`,
    retries: 0,
    reasons:
      segv > 0
        ? [`시작 세그폴트가 ${segv}회 재현됐다(${reps}회 가운데). 공식 S4를 하지 않고 다음 창으로 넘긴다`]
        : failed + timeouts > 0
          ? [`시작 실패가 ${failed + timeouts}회다(세그폴트 아님). 공식 S4를 하지 않는다`]
          : [],
  };
}

/**
 * Node 치명 오류 보고서 깃발. 죽은 프로세스가 보고서를 남기게 `--report-on-fatalerror`·`--report-dir`·`--report-compact`를 쓴다.
 * @param {string} reportDir
 */
export function fatalNodeFlags(reportDir) {
  if (typeof reportDir !== 'string' || reportDir === '') throw new RangeError('치명 오류 보고서 폴더가 필요하다');
  return ['--report-on-fatalerror', `--report-dir=${reportDir}`, '--report-compact'];
}

/** 가까운 순위 백분위(보간 없음). 빈 배열은 null */
function nearRank(xs, p) {
  const s = [...xs].sort((a, b) => a - b);
  if (s.length === 0) return null;
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil(p * s.length) - 1))];
}

/**
 * 호스트 CPU 문: p95(가까운 순위)가 80% 이상이면 공식 S4를 시작하지 않는다(진행 중이면 무효).
 * @param {number[]} samplesPct
 */
export function hostGate(samplesPct) {
  const xs = (Array.isArray(samplesPct) ? samplesPct : []).filter((v) => typeof v === 'number' && Number.isFinite(v) && v >= 0);
  const p95 = nearRank(xs, 0.95);
  if (p95 === null) return { ok: false, p95: null, samples: 0, reason: '호스트 CPU 표본이 없다' };
  return p95 >= 80
    ? { ok: false, p95, samples: xs.length, reason: `호스트 CPU p95 ${p95}% ≥ 80%: 공식 S4를 시작하지 않는다` }
    : { ok: true, p95, samples: xs.length, reason: '' };
}
