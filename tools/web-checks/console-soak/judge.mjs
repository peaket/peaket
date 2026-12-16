// FE-T27 장시간 실행의 판정과 요약 글(순수 함수). 한도의 정본은 docs/frontend.md §5.17 FE-T27 행과 'FE-T27 재는 법'이다.
// 재지 못한 값은 통과가 아니라 '판정 못 함'이다. 무효 사유가 하나라도 있으면 기준이 무엇이든 '판정 못 함'이다.
const HOUR = 3_600_000;

const HEAP_PER_HOUR = 0.05;
const INP_MS = 200;
const INP_DROP_EVERY = 50;
/** 한 바퀴에 탭 전환 두 번, 명령 화면 여닫기 두 번 */
const ACTIONS_PER_CYCLE = 2;
const CHART_POINTS = { console: 900, partner: 180 };
/** 계획한 양에 이 비율을 못 채우면 무효다(표본·스트림·경보) */
const ENOUGH = 0.9;
/** 이만큼 잇달아 같은 화면 값이면 멈춘 것이다 */
const STUCK_SAMPLES = 3;

const finite = (v) => typeof v === 'number' && Number.isFinite(v);
const positive = (v) => finite(v) && v > 0;
const byTime = (a, b) => a.atMs - b.atMs;

function median(values) {
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** 최소제곱 직선의 기울기를 첫 표본의 힙으로 나눈 시간당 비율(0.05가 5%) */
export function heapGrowthPerHour(samples) {
  if (samples.length < 2) throw new Error('힙 기울기는 표본이 둘 이상이어야 낸다');
  const s = [...samples].sort(byTime);
  const hours = s.map((x) => (x.atMs - s[0].atMs) / HOUR);
  const meanX = hours.reduce((a, b) => a + b, 0) / s.length;
  const meanY = s.reduce((a, x) => a + x.heapBytes, 0) / s.length;
  let covariance = 0;
  let variance = 0;
  for (const [i, x] of s.entries()) {
    covariance += (hours[i] - meanX) * (x.heapBytes - meanY);
    variance += (hours[i] - meanX) ** 2;
  }
  return covariance / variance / s[0].heapBytes;
}

/** 시간 차례로 넷으로 나눈 첫 묶음과 마지막 묶음의 노드 수 중앙값 */
export function domGrowth(samples) {
  const s = [...samples].sort(byTime);
  const quarter = Math.max(1, Math.floor(s.length / 4));
  return { first: median(s.slice(0, quarter).map((x) => x.nodes)), last: median(s.slice(-quarter).map((x) => x.nodes)) };
}

/** 50번마다 가장 느린 하나를 뺀 나머지의 최댓값 */
export function inpOf(durations) {
  if (durations.length === 0) throw new Error('조작이 없다');
  return [...durations].sort((a, b) => b - a)[Math.floor(durations.length / INP_DROP_EVERY)];
}

/** 긴 작업을 평상 구간의 것과 뺀 구간에 조금이라도 걸친 것으로 나눈다 */
export function calmLongTasks(longTasks, windows) {
  const overlaps = (t) => windows.some((w) => t.atMs < w.endMs && t.atMs + t.durationMs > w.startMs);
  return { calm: longTasks.filter((t) => !overlaps(t)), excluded: longTasks.filter(overlaps) };
}

/** 구간들이 [from, to] 안에서 덮는 시간(겹친 곳은 한 번만 센다) */
function coveredMs(windows, from, to) {
  let covered = 0;
  let reached = from;
  for (const w of [...windows].sort((a, b) => a.startMs - b.startMs)) {
    const start = Math.max(w.startMs, reached);
    const end = Math.min(w.endMs, to);
    if (end <= start) continue;
    covered += end - start;
    reached = end;
  }
  return covered;
}

/** 기록의 뺀 구간에 계획의 경보 몰림을 더한 것 */
const excludedWindowsOf = ({ plan, excludedWindows }) => [...excludedWindows, ...(plan.burst ? [plan.burst] : [])];

const isTask = (t) => finite(t?.atMs) && finite(t?.durationMs);
const isWindow = (w) => finite(w?.startMs) && finite(w?.endMs);

/** 긴 작업 나누기. 목록을 못 읽으면 null */
function splitLongTasks(record) {
  const { plan, longTasks, excludedWindows } = record;
  if (!Array.isArray(longTasks) || !Array.isArray(excludedWindows)) return null;
  if (!longTasks.every(isTask) || !excludedWindows.every(isWindow)) return null;
  return calmLongTasks(longTasks, [{ startMs: -Infinity, endMs: plan.warmupMs }, ...excludedWindowsOf(record)]);
}

/** 처음 빼는 시간이 지난 표본 */
const judgedSamples = (record) => (Array.isArray(record.samples) ? record.samples.filter((s) => s?.atMs >= record.plan.warmupMs) : []);

const undetermined = (reason) => ({ status: 'undetermined', value: null, reason });
const within = (value, limit) => ({ status: value <= limit ? 'pass' : 'fail', value });

function heapCriterion(record) {
  const samples = judgedSamples(record);
  if (samples.length < 2) return undetermined('처음 빼는 시간 뒤의 표본이 둘보다 적다');
  if (!samples.every((s) => positive(s.heapBytes))) return undetermined('힙을 재지 못한 표본이 있다');
  return within(heapGrowthPerHour(samples), HEAP_PER_HOUR);
}

function domCriterion(record) {
  const samples = judgedSamples(record);
  if (samples.length < 4) return undetermined('처음 빼는 시간 뒤의 표본이 넷보다 적다');
  if (!samples.every((s) => positive(s.nodes))) return undetermined('DOM 노드 수를 재지 못한 표본이 있다');
  const { first, last } = domGrowth(samples);
  return { ...within(last - first, 0), reason: `첫 묶음 ${first}개 → 마지막 묶음 ${last}개` };
}

function longTaskCriterion(record) {
  const split = splitLongTasks(record);
  if (!split) return undetermined('긴 작업이나 뺀 구간의 기록이 없다');
  const { warmupMs, durationMs } = record.plan;
  if (coveredMs(excludedWindowsOf(record), warmupMs, durationMs) > (durationMs - warmupMs) / 2) return undetermined('뺀 구간이 절반을 넘는다(처음 빼는 시간은 세지 않음)');
  return within(split.calm.length, 0);
}

function inpCriterion(record, profile) {
  const { tab, command } = record.interactions?.[profile] ?? {};
  const needed = record.plan.cycles.length * ACTIONS_PER_CYCLE;
  if (!Array.isArray(tab) || !Array.isArray(command)) return undetermined('조작 기록이 없다');
  if (tab.length < needed || command.length < needed) return undetermined(`조작이 모자란다(탭 ${tab.length}번, 명령 화면 ${command.length}번, 저마다 ${needed}번이어야 한다)`);
  const all = [...tab, ...command];
  if (!all.every(finite)) return undetermined('시간을 재지 못한 조작이 있다');
  return within(inpOf(all), INP_MS);
}

function memlabCriterion({ memlab }) {
  if (memlab?.error) return undetermined(`memlab이 견주지 못했다: ${memlab.error}`);
  if (!Number.isInteger(memlab?.leaks) || memlab.leaks < 0) return undetermined('memlab 결과가 없다');
  return within(memlab.leaks, 0);
}

function chartCriterion({ target, charts }) {
  if (!Number.isInteger(charts?.canvases)) return undetermined('그래프를 세지 못했다');
  if (target === 'console' && charts.canvases === 0) return { status: 'not-applicable', value: null, reason: '이 화면에는 시계열 그래프가 없다' };
  if (!positive(charts.maxPoints)) return undetermined('그래프의 점 수를 세지 못했다');
  return within(charts.maxPoints, CHART_POINTS[target]);
}

const HEAP = { id: 'heap', label: '힙의 시간당 증가', limit: HEAP_PER_HOUR, of: heapCriterion };
const DOM = { id: 'dom', label: 'DOM 노드 증가', limit: 0, of: domCriterion };
const CRITERIA = {
  console: [
    HEAP,
    DOM,
    { id: 'long-task', label: '평상 구간의 긴 작업', limit: 0, of: longTaskCriterion },
    { id: 'inp-desktop', label: '조작 반응 INP(데스크톱)', limit: INP_MS, of: (r) => inpCriterion(r, 'desktop') },
    { id: 'inp-tablet', label: '조작 반응 INP(CPU 4배 느린 태블릿)', limit: INP_MS, of: (r) => inpCriterion(r, 'tablet') },
    { id: 'memlab', label: 'memlab 누수 묶음', limit: 0, of: memlabCriterion },
    { id: 'chart-points', label: '그래프 점 수', limit: CHART_POINTS.console, of: chartCriterion },
  ],
  partner: [HEAP, DOM, { id: 'chart-points', label: '그래프 점 수', limit: CHART_POINTS.partner, of: chartCriterion }],
};

/** 표본이 모자라거나 사이가 벌어졌는지. 사이에는 시작에서 첫 표본까지와 마지막 표본에서 끝까지도 든다 */
function sampleReasons({ plan, samples }) {
  if (!Array.isArray(samples)) return ['표본 기록이 없다'];
  const reasons = [];
  if (samples.length < plan.sampleMs.length * ENOUGH) reasons.push(`표본이 모자란다(${samples.length}개, 계획 ${plan.sampleMs.length}개)`);
  const widestPlanned = Math.max(...plan.sampleMs.map((at, i) => at - (plan.sampleMs[i - 1] ?? 0)));
  const marks = [0, ...samples.map((s) => s?.atMs).sort((a, b) => a - b), plan.durationMs];
  const widest = Math.max(...marks.slice(1).map((at, i) => at - marks[i]));
  // 못 잰 시각(NaN)도 여기서 걸리게 '안에 든다'가 아니면 사유로 본다
  if (!(widest <= widestPlanned * 2)) reasons.push(`표본 간격이 계획의 두 배를 넘는다(${Math.round(widest / 1_000)}초). PC가 잠들었을 수 있다`);
  return reasons;
}

function textReasons(samples) {
  if (!Array.isArray(samples)) return [];
  const texts = samples.map((s) => s?.text);
  if (texts.some((t) => typeof t !== 'string' || t.trim() === '')) return ['화면 값을 읽지 못한 표본이 있다'];
  const stuck = texts.findIndex((t, i) => i + STUCK_SAMPLES <= texts.length && texts.slice(i, i + STUCK_SAMPLES).every((x) => x === t));
  return stuck < 0 ? [] : [`화면 값이 표본 ${STUCK_SAMPLES}개 동안 멈췄다(${Math.round(samples[stuck].atMs / 1_000)}초부터)`];
}

function amountReasons(what, amount) {
  if (!positive(amount?.expected) || !finite(amount?.delivered)) return [`${what}의 양을 재지 못했다`];
  if (amount.delivered / amount.expected >= ENOUGH) return [];
  return [`${what}의 양이 정한 것의 90%에 못 미친다(${amount.delivered}/${amount.expected})`];
}

/** 이 실행을 판정에 쓸 수 없는 까닭. 없으면 빈 배열이다 */
export function invalidReasons(record) {
  const { target, mode, plan, elapsedMs, samples, stream, alerts, pageErrors, invalid } = record;
  const reasons = [];
  if (plan.mode !== mode || plan.target !== target) reasons.push(`기록(${target} ${mode})과 계획(${plan.target} ${plan.mode})이 다르다`);
  if (!(elapsedMs >= plan.durationMs)) reasons.push(`정한 길이를 채우지 못했다(${Math.round(elapsedMs / 1_000)}초, 계획 ${plan.durationMs / 1_000}초)`);
  reasons.push(...sampleReasons(record), ...amountReasons('스트림', stream));
  if (target === 'console') reasons.push(...amountReasons('경보', alerts));
  reasons.push(...textReasons(samples));
  if (!Array.isArray(pageErrors)) reasons.push('페이지 오류 기록이 없다');
  else if (pageErrors.length > 0) reasons.push(`페이지 오류 ${pageErrors.length}건: ${pageErrors[0]}`);
  if (!Array.isArray(invalid)) reasons.push('하네스의 무효 기록이 없다');
  else reasons.push(...invalid);
  return reasons;
}

/** 기준마다의 결과와 전체 판정 */
export function judge(record) {
  const criteria = CRITERIA[record.target].map(({ id, label, limit, of }) => ({ id, label, limit, ...of(record) }));
  const has = (status) => criteria.some((c) => c.status === status);
  let status = 'pass';
  if (record.mode === 'smoke') status = 'not-judged';
  else if (invalidReasons(record).length > 0) status = 'undetermined';
  else if (has('fail')) status = 'fail';
  else if (has('undetermined')) status = 'undetermined';
  return { status, criteria };
}

/** 0은 통과이거나 무효 사유 없는 연기 확인, 1은 실패, 2는 나머지다 */
export function exitCodeOf(record, verdict) {
  if (verdict.status === 'not-judged') return invalidReasons(record).length === 0 ? 0 : 2;
  return { pass: 0, fail: 1 }[verdict.status] ?? 2;
}

const VERDICT_TEXT = { pass: '통과', fail: '실패', undetermined: '판정 못 함', 'not-judged': '판정 아님(연기 확인)' };
const CRITERION_TEXT = { pass: '한도 안', fail: '한도 넘음', undetermined: '판정 못 함', 'not-applicable': '대상 없음' };
const TARGET_TEXT = { console: '관제 판매 중 탭', partner: '파트너 판매 현황' };

const percent = (v) => `${(v * 100).toFixed(2)}%`;
const ms = (v) => `${v}ms`;
const UNITS = { heap: percent, 'inp-desktop': ms, 'inp-tablet': ms };
const cell = (text) => String(text).replace(/\s+/g, ' ').replaceAll('|', '\\|');

/** 사람이 읽는 요약. 첫 줄이 판정이다 */
export function summaryMarkdown(record, verdict) {
  const { plan } = record;
  const show = (c, v) => (finite(v) ? (UNITS[c.id] ?? String)(v) : '-');
  const minutes = (v) => (finite(v) ? (v / 60_000).toFixed(1) : '?');
  const reasons = invalidReasons(record);
  const split = splitLongTasks(record);
  const samples = Array.isArray(record.samples) ? record.samples : [];
  const resumes = (record.resumeMs ?? []).filter(finite);
  return [
    `# FE-T27 ${TARGET_TEXT[record.target]}: ${VERDICT_TEXT[verdict.status]}`,
    '',
    `- 커밋 ${record.commit}, ${record.browser}, 시작 ${record.startedAt}`,
    `- 길이 ${minutes(record.elapsedMs)}분(계획 ${minutes(plan.durationMs)}분), 표본 ${samples.length}개(계획 ${plan.sampleMs.length}개)`,
    `- 스트림 ${record.stream?.delivered}/${record.stream?.expected}${record.alerts ? `, 경보 ${record.alerts.delivered}/${record.alerts.expected}` : ''}`,
    `- 뺀 구간(처음 ${minutes(plan.warmupMs)}분 포함)의 긴 작업 ${split ? split.excluded.length : '?'}개`,
    ...(resumes.length > 0 ? [`- 숨겼다 돌아온 뒤 첫 값까지(기록만): 가장 긴 것 ${Math.max(...resumes)}ms, 중앙값 ${median(resumes)}ms`] : []),
    ...(record.tabletSlowdown ? [`- 태블릿의 CPU는 ${record.tabletSlowdown.asked}배 느리게 시켰고, 잰 값은 ${record.tabletSlowdown.measured}배였다`] : []),
    '',
    '| 기준 | 결과 | 값 | 한도 | 설명 |',
    '| --- | --- | --- | --- | --- |',
    ...verdict.criteria.map((c) => `| ${c.label} | ${CRITERION_TEXT[c.status]} | ${show(c, c.value)} | ${show(c, c.limit)} | ${c.reason ? cell(c.reason) : ''} |`),
    '',
    ...(reasons.length > 0 ? ['무효 사유:', '', ...reasons.map((r) => `- ${cell(r)}`), ''] : []),
  ].join('\n');
}
