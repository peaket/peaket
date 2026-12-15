// F-08-10-tools-2026-12-14(HOT-500, V-T18): 본구간 앞뒤의 cAdvisor 글에서 파드별 CPU 코어와 스로틀 비율을 낸다.
// docs/verification.md §3.9 '발생기 지표와 무효 판정'의 --stage-cpu. Node만 읽는다.

const LINE_RE = /^([a-zA-Z_:][a-zA-Z0-9_:]*)(?:\{([^}]*)\})?\s+(\S+)(?:\s+\S+)?$/;
const LABEL_RE = /([a-zA-Z_][a-zA-Z0-9_]*)="((?:[^"\\]|\\.)*)"/g;

function labelsOf(raw) {
  const labels = {};
  if (!raw) return labels;
  for (const m of raw.matchAll(LABEL_RE)) labels[m[1]] = m[2].replace(/\\(["\\])/g, '$1');
  return labels;
}

function numberValue(raw) {
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

/**
 * cAdvisor 텍스트(container_cpu_usage_seconds_total·container_cpu_cfs_periods_total·
 * container_cpu_cfs_throttled_periods_total·container_cpu_cfs_throttled_seconds_total)를
 * { [pod]: { [container]: { cpuSeconds, throttledSeconds, periods, throttledPeriods } } }로 읽는다.
 * container 이름이 빈 줄(파드 전체 합)과 pod 이름이 빈 줄(노드)은 뺀다.
 * 읽을 컨테이너 CPU가 없거나 꼴이 틀리면 Error.
 * @param {string} text
 */
export function parseCadvisor(text) {
  if (typeof text !== 'string') throw new TypeError('cAdvisor 글은 문자열이다');
  const out = {};
  let series = 0;
  for (const rawLine of text.split('\n')) {
    const line = rawLine.replace(/\r$/, '').trim();
    if (!line || line.startsWith('#')) continue;
    const m = LINE_RE.exec(line);
    if (!m) throw new Error('cAdvisor 지표 줄 꼴이 틀렸다');
    const [, name, rawLabels, rawValue] = m;
    const value = numberValue(rawValue);
    if (value === null) throw new Error(`cAdvisor 지표 값이 수가 아니다: ${name}`);
    const labels = labelsOf(rawLabels);
    const pod = labels.pod;
    const container = labels.container;
    if (!pod || !container) continue;
    let field;
    if (name === 'container_cpu_usage_seconds_total') field = 'cpuSeconds';
    else if (name === 'container_cpu_cfs_periods_total') field = 'periods';
    else if (name === 'container_cpu_cfs_throttled_periods_total') field = 'throttledPeriods';
    else if (name === 'container_cpu_cfs_throttled_seconds_total') field = 'throttledSeconds';
    else continue;
    if (field === 'cpuSeconds') series += 1;
    if (!out[pod]) out[pod] = {};
    if (!out[pod][container]) out[pod][container] = { cpuSeconds: null, throttledSeconds: null, periods: null, throttledPeriods: null };
    out[pod][container][field] = value;
  }
  if (series === 0) throw new Error('cAdvisor 글에서 컨테이너 CPU를 읽지 못했다');
  return out;
}

/**
 * 파드별 { cores, throttleRatio, why? }. 카운터가 줄었거나 파드·컨테이너가 바뀌면 그 파드는 cores·throttleRatio가 null과 까닭.
 * throttleRatio는 스로틀된 기간 ÷ 전체 기간이고, CPU 한도가 없어 기간 칸이 없으면 0이 아니라 null이다.
 * @param {ReturnType<typeof parseCadvisor>} before
 * @param {ReturnType<typeof parseCadvisor>} after
 * @param {number} seconds
 */
export function stageCpuBetween(before, after, seconds) {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 0) throw new RangeError(`표본 사이 시간은 양의 수다: ${seconds}`);
  if (!before || typeof before !== 'object' || !after || typeof after !== 'object') throw new RangeError('cAdvisor 표본이 객체가 아니다');
  const pods = new Set([...Object.keys(before), ...Object.keys(after)]);
  const out = {};
  for (const pod of pods) {
    const bPod = before[pod];
    const aPod = after[pod];
    if (!bPod) {
      out[pod] = { cores: null, throttleRatio: null, why: '새로 생긴 파드다' };
      continue;
    }
    if (!aPod) {
      out[pod] = { cores: null, throttleRatio: null, why: '사라진 파드다' };
      continue;
    }
    const containers = new Set([...Object.keys(bPod), ...Object.keys(aPod)]);
    let cpuDelta = 0;
    let throttleRatio = null;
    let periodDelta = 0;
    let throttledDelta = 0;
    let sawPeriods = false;
    let why = null;
    for (const c of containers) {
      const b = bPod[c];
      const a = aPod[c];
      if (!b || !a) {
        why = `컨테이너 ${c}가 바뀌었다`;
        break;
      }
      if (typeof b.cpuSeconds !== 'number' || typeof a.cpuSeconds !== 'number') {
        why = `컨테이너 ${c}의 CPU 값이 없다`;
        break;
      }
      if (a.cpuSeconds < b.cpuSeconds) {
        why = `컨테이너 ${c}의 CPU 카운터가 줄었다(다시 시작)`;
        break;
      }
      cpuDelta += a.cpuSeconds - b.cpuSeconds;
      const bHas = b.periods !== null || b.throttledPeriods !== null;
      const aHas = a.periods !== null || a.throttledPeriods !== null;
      if (bHas || aHas) {
        if (typeof b.periods !== 'number' || typeof a.periods !== 'number' || typeof b.throttledPeriods !== 'number' || typeof a.throttledPeriods !== 'number') {
          why = `컨테이너 ${c}의 스로틀 카운터가 바뀌었다`;
          break;
        }
        if (a.periods < b.periods || a.throttledPeriods < b.throttledPeriods) {
          why = `컨테이너 ${c}의 스로틀 카운터가 줄었다(다시 시작)`;
          break;
        }
        sawPeriods = true;
        periodDelta += a.periods - b.periods;
        throttledDelta += a.throttledPeriods - b.throttledPeriods;
      }
    }
    if (why !== null) {
      out[pod] = { cores: null, throttleRatio: null, why };
      continue;
    }
    const cores = cpuDelta / seconds;
    if (sawPeriods) throttleRatio = periodDelta > 0 ? throttledDelta / periodDelta : null;
    out[pod] = { cores, throttleRatio };
  }
  return out;
}
