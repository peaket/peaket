// F-04-17 남은 몫 2차(LCH-220 ⑬·⑭, FX-T8 ⑨): 재생 화면 고르기 연결의 순수 계산 시험.
// 정본: docs/features/forensic-replay.md §2.1 '연결의 뜻'·집계 정의·후보 패널의 그림·고르기·값, §2.3 끌기·누르기. 계획 docs/review/plans/F-04-17.md §17.3·§17.4.
// 기대값은 정본 규칙(시작 이상·끝 미만, 초 단위로 맞춤, 시간창 끝에서 자름)으로 이 시험 안에서 따로 센다. 코드 상수를 가져오지 않는다.
// 이미 있는 모듈(crossfilter.ts의 summarize·timelineSeries, playback.ts의 rangeFromInput)은 '새 함수의 결과를 넣으면 시험이 따로 센 값과 같다'를 보는 데만 쓴다.
// 모듈(linking.ts)이 없어도 파일 단위로 죽지 않고 시험마다 단언으로 실패하게 동적 import를 null로 받는다(architecture §8.6 4의 3).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { columnsFromRows, RESULT } from '../../../entities/replay/model/events.ts';
import { summarize, timelineSeries } from './crossfilter.ts';
import { rangeFromInput } from './playback.ts';

async function load() {
  try {
    return await import('./linking.ts');
  } catch (err) {
    if (err && err.code === 'ERR_MODULE_NOT_FOUND') return null;
    throw err;
  }
}

const linking = await load();

function need(name) {
  assert.ok(linking, '고르기 연결 모듈(src/widgets/replay-viewer/model/linking.ts)이 없다');
  assert.equal(typeof linking[name], 'function', `${name}이 없다`);
  return linking[name];
}

// 정본 §4.1 사건 종류 값
const KIND = { ADMIT: 1, HOLD_TRY: 2, PAY_TRY: 4, SALE: 5, QUEUE_ENTER: 7 };
// 작은 합성 파일과 같은 시간창 T−10:00~T+02:00(정본 §4.3 로비 10분 + 시간창 2분). 코드의 기본 시간창(30분)과 다르다
const B = Object.freeze({ fromMs: -600_000, toMs: 120_000 });
const MINUS = '−';
const sorted = (set) => [...set].sort((a, b) => a - b);

/** 정본 §2.1 집계 정의를 전 행을 돌며 따로 센다(비트마스크를 쓰지 않는다) */
function bruteSummary(rows, keep, pass) {
  const sessions = new Set();
  const bots = new Set();
  const members = new Set();
  let count = 0;
  let holdTries = 0;
  let conflicts = 0;
  let held = 0;
  let sales = 0;
  rows.forEach((row, i) => {
    if (keep[i] !== 1 || !pass(row)) return;
    count += 1;
    const session = row.session ?? 0;
    sessions.add(session);
    if ((row.bot_tier ?? 0) !== 0) bots.add(session);
    if ((row.member ?? 0) === 1) members.add(session);
    if (row.kind === KIND.HOLD_TRY) {
      holdTries += 1;
      if (row.result === RESULT.CONFLICT) conflicts += 1;
      if (row.result === RESULT.HELD) held += 1;
    }
    if (row.kind === KIND.SALE) sales += 1;
  });
  return {
    rows: count,
    sessions: sessions.size,
    holdTries,
    conflictRate: holdTries === 0 ? 0 : conflicts / holdTries,
    holdToSaleRate: held === 0 ? 0 : sales / held,
    candidateRate: sessions.size === 0 ? 0 : bots.size / sessions.size,
    memberSessions: members.size,
  };
}

/** 정본 §2.1: 시간창 시작을 0초로 두고 1초 칸으로 센다. 시간창 밖 행은 넣지 않는다 */
function bruteTimeline(rows, keep, bounds, pass) {
  const buckets = [];
  for (let at = bounds.fromMs; at < bounds.toMs; at += 1_000) buckets.push({ atMs: at, queueEnter: 0, holdTry: 0, conflict: 0, sale: 0 });
  rows.forEach((row, i) => {
    if (keep[i] !== 1 || row.t_ms < bounds.fromMs || row.t_ms >= bounds.toMs || !pass(row)) return;
    const bucket = buckets[Math.floor((row.t_ms - bounds.fromMs) / 1_000)];
    if (row.kind === KIND.QUEUE_ENTER) bucket.queueEnter += 1;
    if (row.kind === KIND.HOLD_TRY) {
      bucket.holdTry += 1;
      if (row.result === RESULT.CONFLICT) bucket.conflict += 1;
    }
    if (row.kind === KIND.SALE) bucket.sale += 1;
  });
  return buckets;
}

const inRange = (range) => (row) => row.t_ms >= range.fromMs && row.t_ms < range.toMs;
const inSection1 = (row) => (row.section ?? 0) === 1;

test('LCH-220 ⑬ 타임라인 구간은 교차 필터 조건의 시간 차원 [시작, 끝)이 되고 타임라인 막대는 자기 구간으로 거르지 않는다', () => {
  // 구간 [−1,000, 5,000)의 경계 양쪽(시작·끝과 같은 시각, ±1ms), 다른 구역, 버린 사건(keep 0), 시간창 양 끝을 둔다
  const range = { fromMs: -1_000, toMs: 5_000 };
  const rows = [
    { t_ms: -700_000, kind: KIND.QUEUE_ENTER, section: 1, session: 10 }, // 시간창 밖
    { t_ms: -600_000, kind: KIND.QUEUE_ENTER, section: 1, session: 8 }, // 시간창 시작
    { t_ms: -1_001, kind: KIND.HOLD_TRY, section: 1, seat: 1, result: RESULT.HELD, session: 1 }, // 구간 시작 −1ms
    { t_ms: -1_000, kind: KIND.HOLD_TRY, section: 1, seat: 2, result: RESULT.CONFLICT, session: 2 }, // 구간 시작
    { t_ms: -999, kind: KIND.SALE, section: 1, seat: 1, session: 1 }, // 구간 시작 +1ms
    { t_ms: 0, kind: KIND.QUEUE_ENTER, section: 1, session: 3, bot_tier: 2 },
    { t_ms: 1_500, kind: KIND.HOLD_TRY, section: 1, seat: 5, result: RESULT.HELD, session: 2, member: 1 },
    { t_ms: 2_000, kind: KIND.HOLD_TRY, section: 2, seat: 6, result: RESULT.HELD, session: 6 }, // 다른 구역
    { t_ms: 3_000, kind: KIND.HOLD_TRY, section: 1, seat: 7, result: RESULT.HELD, session: 7 }, // 버린 사건
    { t_ms: 4_999, kind: KIND.HOLD_TRY, section: 1, seat: 4, result: RESULT.HELD, session: 4 }, // 구간 끝 −1ms
    { t_ms: 5_000, kind: KIND.SALE, section: 1, seat: 4, session: 4 }, // 구간 끝
    { t_ms: 5_001, kind: KIND.HOLD_TRY, section: 1, seat: 9, result: RESULT.CONFLICT, session: 5 }, // 구간 끝 +1ms
    { t_ms: 119_999, kind: KIND.SALE, section: 1, seat: 2, session: 9 }, // 시간창 끝 −1ms
  ];
  const keep = Uint8Array.from(rows, (row) => (row.session === 7 ? 0 : 1));
  const columns = columnsFromRows(rows);
  const inRangeAndSection1 = (row) => inRange(range)(row) && inSection1(row);
  const inWindowAndSection1 = (row) => inRange(B)(row) && inSection1(row);
  // 빈 결과가 통과로 새지 않게: 구간이 들면 요약이 달라지고, 막대를 구간으로 거르면 막대가 달라진다
  const expectedSummary = bruteSummary(rows, keep, inRangeAndSection1);
  // 시험 데이터: 구간 안 구역 1의 버리지 않은 홀드 시도는 시작 시각(−1,000)·1,500·끝 −1ms(4,999)의 셋
  assert.equal(expectedSummary.holdTries, 3);
  assert.notDeepEqual(expectedSummary, bruteSummary(rows, keep, inWindowAndSection1), '구간이 요약을 바꿔야 비교가 뜻이 있다');
  const expectedTimeline = bruteTimeline(rows, keep, B, inSection1);
  assert.equal(expectedTimeline.length, 720);
  assert.notDeepEqual(expectedTimeline, bruteTimeline(rows, keep, B, inRangeAndSection1), '막대를 구간으로 거르면 달라져야 비교가 뜻이 있다');

  const conditionFilter = need('conditionFilter');
  const timelineFilter = need('timelineFilter');

  // 교차 필터 값에 남은 낡은 시간 값(5·6)을 구간이 덮는다. 입력 객체는 바뀌지 않는다
  const panel = { sections: [1], kinds: [2], fromMs: 5, toMs: 6 };
  const panelBefore = structuredClone(panel);
  const withRange = conditionFilter(panel, range, B);
  assert.deepEqual(withRange, { sections: [1], kinds: [2], fromMs: -1_000, toMs: 5_000 });
  assert.notEqual(withRange, panel, 'conditionFilter는 새 객체를 낸다');
  assert.deepEqual(panel, panelBefore, 'conditionFilter가 받은 필터를 바꿨다');
  // 구간을 고르지 않으면(null) 시간창 전체
  assert.deepEqual(conditionFilter(panel, null, B), { sections: [1], kinds: [2], fromMs: -600_000, toMs: 120_000 });
  assert.deepEqual(panel, panelBefore, 'conditionFilter가 받은 필터를 바꿨다');

  // 타임라인 막대의 조건은 자기 차원(시간)을 빼고 시간창 전체다
  const timelinePanel = { sections: [1], fromMs: 0, toMs: 1 };
  const timelineBefore = structuredClone(timelinePanel);
  const forTimeline = timelineFilter(timelinePanel, B);
  assert.deepEqual(forTimeline, { sections: [1], fromMs: -600_000, toMs: 120_000 });
  assert.notEqual(forTimeline, timelinePanel, 'timelineFilter는 새 객체를 낸다');
  assert.deepEqual(timelinePanel, timelineBefore, 'timelineFilter가 받은 필터를 바꿨다');

  // 부르는 쪽이 결과를 실제로 쓴다: 요약·막대가 시험이 따로 센 값과 같다
  const section1 = { sections: [1], fromMs: 5, toMs: 6 };
  assert.deepEqual(summarize(columns, keep, conditionFilter(section1, range, B)), expectedSummary, '요약 = 구간 [시작, 끝)·구역 1·keep 1의 전 행 셈');
  assert.deepEqual(summarize(columns, keep, conditionFilter(section1, null, B)), bruteSummary(rows, keep, inWindowAndSection1), '구간이 없으면 시간창 전체의 전 행 셈');
  assert.deepEqual(
    timelineSeries(columns, keep, B, timelineFilter(conditionFilter(section1, range, B), B)),
    expectedTimeline,
    '막대 = 구간 밖도 세고 구역 1·keep 1만 거른 전 행 셈',
  );
});

test('LCH-220 ⑭ 후보 고르기는 세션을 고르고 같은 고르기를 새 조건으로 다시 세며 요약에는 고른 세션의 사건만 넣는다', () => {
  // sessionKeep: 세션 조건은 '버리지 않은 사건' 표시에 곱한다(정본 §2.1 연결의 뜻)
  const keepRows = [
    { t_ms: 0, kind: KIND.QUEUE_ENTER, session: 1 },
    { t_ms: 10, kind: KIND.QUEUE_ENTER, session: 2 },
    { t_ms: 20, kind: KIND.QUEUE_ENTER, session: 5 },
    { t_ms: 30, kind: KIND.ADMIT, session: 2 }, // keep 0
    { t_ms: 40, kind: KIND.QUEUE_ENTER, session: 3 },
    { t_ms: 50, kind: KIND.ADMIT, session: 5 },
  ];
  const keepColumns = columnsFromRows(keepRows);
  const baseKeep = Uint8Array.from([1, 1, 1, 0, 1, 1]);
  const baseBefore = Array.from(baseKeep);

  // 후보 패널: 산점도 점(세션 하나에 점 하나). 영역은 가로·세로 모두 [시작, 끝)(정본 §2.1). 축 끝 값(10ms·10s·0·1)과 다른 값으로 고른다
  const area = { x0: 20, x1: 2_000, y0: 0.2, y1: 0.8 };
  const points = [
    { session: 11, x: 100, y: 0.5, bot: true },
    { session: 12, x: 2_000, y: 0.5, bot: false }, // 가로 끝
    { session: 13, x: 20, y: 0.5, bot: false }, // 가로 시작
    { session: 14, x: 19.999, y: 0.5, bot: true },
    { session: 15, x: 500, y: 0.2, bot: true }, // 세로 시작
    { session: 16, x: 500, y: 0.8, bot: false }, // 세로 끝
    { session: 17, x: 500, y: 0.1999, bot: false },
  ];

  // 연구 분포: 첫 홀드(first_hold_ms)가 [300, 900)인 세션. 구간 [0, 10,000)로 좁히면 그 밖에만 사건이 있는 세션이 빠진다
  const hold = (t, session, firstHold, extra = {}) => ({ t_ms: t, kind: KIND.HOLD_TRY, seat: session, section: 1, result: RESULT.HELD, session, first_hold_ms: firstHold, ...extra });
  const queue = (t, session, firstHold, extra = {}) => ({ t_ms: t, kind: KIND.QUEUE_ENTER, section: 1, session, first_hold_ms: firstHold, ...extra });
  const distRows = [
    queue(-5_000, 21, 300),
    hold(1_000, 21, 300), // 첫 홀드 = 시작(300) → 든다
    queue(-4_000, 22, 900),
    hold(2_500, 22, 900), // 첫 홀드 = 끝(900) → 빠진다
    hold(20_000, 23, 500), // 든다. 구간 [0, 10,000) 밖에만 있다
    hold(3_000, 24, 299), // 시작 −1ms → 빠진다
    hold(3_500, 25, 600), // keep 0 → 빠진다
    queue(4_000, 26, 0), // 첫 홀드 없음 → 빠진다
    hold(2_000, 27, 450, { bot_tier: 1 }), // 든다
    { t_ms: 6_000, kind: KIND.SALE, seat: 27, section: 1, session: 27 },
  ];
  const distColumns = columnsFromRows(distRows);
  const distKeep = Uint8Array.from(distRows, (row) => (row.session === 25 ? 0 : 1));
  const narrow = { fromMs: 0, toMs: 10_000 };
  // 조건(구간)으로 좁힌 keep을 시험 안에서 만든다(시작 이상·끝 미만, keep 1)
  const narrowKeep = Uint8Array.from(distRows, (row, i) => (distKeep[i] === 1 && inRange(narrow)(row) ? 1 : 0));

  // 조사 기준선: 묶음 계정(member 1) 세션 가운데 그 단계 시간이 있는 세션
  const step = (t, kind, session, member) => ({ t_ms: t, kind, session, member, ...(kind === KIND.HOLD_TRY ? { seat: session, result: RESULT.HELD } : {}) });
  const baseRows = [
    // 31: 묶음 계정, 판매까지 모든 단계
    step(-9_000, KIND.QUEUE_ENTER, 31, 1),
    step(-8_000, KIND.ADMIT, 31, 1),
    step(-7_000, KIND.HOLD_TRY, 31, 1),
    step(-6_000, KIND.PAY_TRY, 31, 1),
    step(-5_000, KIND.SALE, 31, 1),
    // 32: 묶음 계정, 입장 확정까지만(입장 확정 → 첫 홀드 시간이 없다)
    step(-9_500, KIND.QUEUE_ENTER, 32, 1),
    step(-8_500, KIND.ADMIT, 32, 1),
    // 33: 묶음 밖, 모든 단계 → 기준선 고르기에 들지 않는다
    step(-9_200, KIND.QUEUE_ENTER, 33, 0),
    step(-8_200, KIND.ADMIT, 33, 0),
    step(-7_200, KIND.HOLD_TRY, 33, 0),
    // 34: 묶음 계정, 입장 확정·첫 홀드가 구간 [0, 10,000) 안
    step(-9_100, KIND.QUEUE_ENTER, 34, 1),
    step(4_000, KIND.ADMIT, 34, 1),
    step(4_500, KIND.HOLD_TRY, 34, 1),
  ];
  const baseColumns = columnsFromRows(baseRows);
  const allKeep = new Uint8Array(baseRows.length).fill(1);
  const baseNarrowKeep = Uint8Array.from(baseRows, (row) => (inRange(narrow)(row) ? 1 : 0));

  // 같은 고르기를 좁힌 조건으로 다시 세면 집합이 달라야 비교가 뜻이 있다(시험 안의 셈: 위 주석의 든다·빠진다)
  const distAll = [21, 23, 27];
  const distNarrow = [21, 27];
  const baselineAll = [31, 34];
  const baselineNarrow = [34];
  assert.notDeepEqual(distAll, distNarrow);
  assert.notDeepEqual(baselineAll, baselineNarrow);
  const sessionSummary = bruteSummary(distRows, distKeep, (row) => inRange(narrow)(row) && distNarrow.includes(row.session));
  assert.notDeepEqual(sessionSummary, bruteSummary(distRows, distKeep, inRange(narrow)), '세션 조건이 요약을 바꿔야 비교가 뜻이 있다');

  const sessionKeep = need('sessionKeep');
  const selectedSessions = need('selectedSessions');

  // 고르기 없음(null): 받은 keep을 그대로(복사하지 않음)
  assert.equal(sessionKeep(keepColumns, baseKeep, null), baseKeep, 'sessions가 null이면 같은 배열이어야 한다');
  const kept = sessionKeep(keepColumns, baseKeep, new Set([2, 5]));
  assert.ok(kept instanceof Uint8Array, 'sessionKeep은 Uint8Array를 낸다');
  assert.notEqual(kept, baseKeep, '세션 조건이 있으면 새 배열이다');
  // 세션 2·5인 행만 1. 세션 2의 keep 0 행(넷째)은 세션이 맞아도 0
  assert.deepEqual(Array.from(kept), [0, 1, 1, 0, 0, 1]);
  assert.deepEqual(Array.from(sessionKeep(keepColumns, baseKeep, new Set())), [0, 0, 0, 0, 0, 0], '빈 집합이면 모두 0');
  assert.deepEqual(Array.from(baseKeep), baseBefore, 'sessionKeep이 받은 keep을 바꿨다');

  // 산점도: 가로·세로 [시작, 끝) 경계 양쪽
  const scatter = selectedSessions({ kind: 'scatter', bounds: area }, keepColumns, baseKeep, points);
  assert.ok(scatter instanceof Set, 'selectedSessions는 Set을 낸다');
  assert.deepEqual(sorted(scatter), [11, 13, 15]);

  // 연구 분포: 첫 홀드가 fromMs인 세션은 들고 toMs인 세션은 빠진다. 버린 사건만 있는 세션도 빠진다
  const distribution = { kind: 'distribution', fromMs: 300, toMs: 900 };
  assert.deepEqual(sorted(selectedSessions(distribution, distColumns, distKeep, [])), distAll);
  // 같은 고르기를 구간으로 좁힌 keep으로 다시 센다
  assert.deepEqual(sorted(selectedSessions(distribution, distColumns, narrowKeep, [])), distNarrow);

  // 조사 기준선: '입장 확정 → 첫 홀드' 칸은 그 시간이 있는 묶음 계정 세션만. '대기열 진입 → 입장 확정' 칸은 32도 든다
  assert.deepEqual(sorted(selectedSessions({ kind: 'baseline', stage: 'admitToHold' }, baseColumns, allKeep, [])), baselineAll);
  assert.deepEqual(sorted(selectedSessions({ kind: 'baseline', stage: 'queueToAdmit' }, baseColumns, allKeep, [])), [31, 32, 34]);
  assert.deepEqual(sorted(selectedSessions({ kind: 'baseline', stage: 'admitToHold' }, baseColumns, baseNarrowKeep, [])), baselineNarrow);

  // 요약에는 고른 세션의 사건만: summarize(…, sessionKeep(…), 조건) = 세션 조건을 더한 전 행 셈
  const chosen = selectedSessions(distribution, distColumns, narrowKeep, []);
  assert.deepEqual(
    summarize(distColumns, sessionKeep(distColumns, distKeep, chosen), { fromMs: narrow.fromMs, toMs: narrow.toMs }),
    sessionSummary,
  );
  assert.deepEqual(
    summarize(distColumns, sessionKeep(distColumns, distKeep, null), { fromMs: narrow.fromMs, toMs: narrow.toMs }),
    bruteSummary(distRows, distKeep, inRange(narrow)),
    '고르기가 없으면 조건만의 전 행 셈',
  );
});

test('FX-T8 ⑨ 타임라인을 끈 구간과 누른 재생 위치는 초 단위로 맞춰 숫자 입력과 같은 값을 낸다', () => {
  const rangeFromDrag = need('rangeFromDrag');
  const playheadFromRatio = need('playheadFromRatio');
  // 시간창 720,000ms의 25%·50% = T−07:00·T−04:00(정본 §2.3: 끌어서 고른 구간은 같은 초를 숫자로 넣은 구간과 같다)
  const quarterToHalf = { fromMs: -420_000, toMs: -240_000 };
  assert.deepEqual(rangeFromInput(`T${MINUS}07:00`, `T${MINUS}04:00`, B), quarterToHalf, '숫자 입력 기준값');
  assert.deepEqual(rangeFromDrag(0.25, 0.5, B), quarterToHalf);
  assert.deepEqual(rangeFromDrag(0.5, 0.25, B), quarterToHalf, '거꾸로 끈 것도 작은 끝부터');
  // 시간창 밖으로 끌면 시간창 끝에서 자른다
  assert.deepEqual(rangeFromDrag(-0.1, 1.2, B), { fromMs: -600_000, toMs: 120_000 });
  // −419,600ms를 가리키는 비율 → 가장 가까운 초 −420,000(버림이면 −419,000)
  assert.equal(rangeFromDrag(180_400 / 720_000, 0.5, B)?.fromMs, -420_000);
  // −400ms를 가리키는 비율 → 0초. −0을 내지 않는다
  const nearZero = rangeFromDrag(0.75, 599_600 / 720_000, B);
  assert.deepEqual(nearZero, { fromMs: -60_000, toMs: 0 });
  assert.equal(Object.is(nearZero?.toMs, -0), false, '−0을 냈다');
  // 두 끝이 같은 초가 되면 구간을 만들지 않는다. 유한하지 않은 비율도 구간이 없다
  assert.equal(rangeFromDrag(0.25, 0.2500001, B), null);
  assert.equal(rangeFromDrag(Number.NaN, 0.5, B), null);
  assert.equal(rangeFromDrag(0.5, Number.NaN, B), null);
  // 무한대도 유한하지 않은 비율이다(계획 §17.4, 시험 리뷰 TR4-03). 잘라서 시간창 끝으로 만들지 않는다
  assert.equal(rangeFromDrag(Number.POSITIVE_INFINITY, 0.5, B), null);
  assert.equal(rangeFromDrag(0.5, Number.NEGATIVE_INFINITY, B), null);
  // 두 비율이 시간창 밖 같은 쪽이면 잘려 같은 끝이 되므로 구간이 없다
  assert.equal(rangeFromDrag(1.1, 1.2, B), null);
  assert.equal(rangeFromDrag(-0.5, -0.2, B), null);

  // 누르기만 하면 재생 위치: 같은 반올림·자르기
  assert.equal(playheadFromRatio(0.5, B), -240_000);
  assert.equal(playheadFromRatio(-1, B), -600_000);
  assert.equal(playheadFromRatio(2, B), 120_000);
  // 0.123456 → −511,111.68ms → 가장 가까운 초 −511,000
  assert.equal(playheadFromRatio(0.123456, B), -511_000);
  const zero = playheadFromRatio(599_600 / 720_000, B);
  assert.equal(zero, 0);
  assert.equal(Object.is(zero, -0), false, '−0을 냈다');
  // 유한하지 않은 비율은 시간창 시작(계획 §17.4). 무한대도 끝으로 자르지 않는다(시험 리뷰 TR4-03)
  assert.equal(playheadFromRatio(Number.NaN, B), -600_000);
  assert.equal(playheadFromRatio(Number.POSITIVE_INFINITY, B), -600_000);
  assert.equal(playheadFromRatio(Number.NEGATIVE_INFINITY, B), -600_000);

  const results = [
    rangeFromDrag(0.25, 0.5, B),
    rangeFromDrag(0.5, 0.25, B),
    rangeFromDrag(-0.1, 1.2, B),
    rangeFromDrag(180_400 / 720_000, 0.5, B),
    nearZero,
  ].flatMap((r) => [r?.fromMs, r?.toMs]);
  results.push(playheadFromRatio(0.5, B), playheadFromRatio(0.123456, B), zero);
  for (const value of results) assert.equal(Number.isInteger(value) && value % 1_000 === 0, true, `${value}가 1,000의 배수가 아니다`);
});
