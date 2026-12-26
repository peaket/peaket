// F-04-17 남은 몫 3차-가(LCH-220 ㉑~㉔): 좌석맵 replay 변형의 격자·카메라·구역 상자·흐림·몸짓 순수 계산 시험.
// 정본: docs/features/forensic-replay.md §2.1 '좌석맵 replay 변형'(그리기·구역 상자·흐림·확대·축소)·§2.3 끌기·누르기,
// docs/frontend.md §5.2 '두 단계 그리기'([+]·[−] 1.5배, 가장 크게 확대한 좌석 64px, 배치 밖 빈 곳 묶기). 계획 docs/review/plans/F-04-17.md §18.3·§18.4.
// 격자 모양(열 수·칸·가운데 맞춤)은 정본이 아니라 계획 §18.4의 공개 인터페이스라, 기대값은 그 식을 이 시험 안에서 따로 셈한 값이다. 코드 상수를 가져오지 않는다.
// 이미 있는 모듈(events.ts의 columnsFromRows·RESULT, scenario.ts의 생성기)은 시험 열과 작은 합성 파일을 만드는 데만 쓴다.
// 모듈(seat-view.ts)이 없어도 파일 단위로 죽지 않고 시험마다 단언으로 실패하게 동적 import를 null로 받는다(architecture §8.6 4의 3).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { columnsFromRows, RESULT } from '../../../entities/replay/model/events.ts';
import { defaultParams, generateScenario } from '../../../features/scenario/model/scenario.ts';

async function load() {
  try {
    return await import('./seat-view.ts');
  } catch (err) {
    if (err && err.code === 'ERR_MODULE_NOT_FOUND') return null;
    throw err;
  }
}

const view = await load();

function need(name) {
  assert.ok(view, '좌석맵 보기 모듈(src/widgets/replay-viewer/model/seat-view.ts)이 없다');
  assert.equal(typeof view[name], 'function', `${name}이 없다`);
  return view[name];
}

function needValue(name) {
  assert.ok(view, '좌석맵 보기 모듈(src/widgets/replay-viewer/model/seat-view.ts)이 없다');
  assert.notEqual(view[name], undefined, `${name}이 없다`);
  return view[name];
}

// 그림 크기(계획 §18.4: 지금 좌석맵과 같은 880×520, 기기 화소 배율로 늘리지 않는다)
const WIDTH = 880;
const HEIGHT = 520;
const EPS = 1e-9;
// 정본 §4.1 사건 종류 값과 좌석 없음
const KIND = { HOLD_TRY: 2, PAY_TRY: 4, SALE: 5, QUEUE_ENTER: 7 };
const NO_SEAT = 0xffffffff;
// 작은 합성 파일(tools/web-checks/forensics/files.spec.mjs의 SMALL과 같은 값): 좌석 1,000·구역 3·대기 2,500·시간창 2분·봇 0.3
const SMALL = { seats: 1_000, sectionCount: 3, queueSize: 2_500, windowMs: 120_000, botRatio: 0.3 };

function near(actual, expected, label) {
  assert.ok(Number.isFinite(actual) && Math.abs(actual - expected) <= EPS, `${label}: ${actual}가 ${expected}와 1e−9 안이어야 한다`);
}

function nearCamera(actual, expected, label) {
  assert.ok(actual && typeof actual === 'object', `${label}: 카메라가 아니다`);
  near(actual.scale, expected.scale, `${label} 배율`);
  near(actual.tx, expected.tx, `${label} 가로 이동`);
  near(actual.ty, expected.ty, `${label} 세로 이동`);
}

function nearGrid(actual, expected, label) {
  for (const key of ['seatCount', 'columns', 'rows', 'cell', 'width', 'height']) assert.equal(actual[key], expected[key], `${label} ${key}`);
  near(actual.originX, expected.originX, `${label} 시작 가로`);
  near(actual.originY, expected.originY, `${label} 시작 세로`);
}

test('LCH-220 ㉑ 좌석 번호 격자는 전체 보기가 그림에 맞고 확대는 [+]·[−] 1.5배로 좌석 64px까지다', () => {
  const seatGrid = need('seatGrid');
  const maxScale = need('maxScale');
  const zoomCamera = need('zoomCamera');
  const cameraLimits = need('cameraLimits');
  const FIT = needValue('FIT_CAMERA');

  // 정본 값: [+]·[−] 1.5배, 가장 크게 확대한 좌석 64px(docs/frontend.md §5.2), 화살표 한 번은 보이는 폭·높이의 10%(§2.1 [가정])
  assert.equal(needValue('ZOOM_STEP'), 1.5);
  assert.equal(needValue('MAX_CELL_PX'), 64);
  assert.equal(needValue('PAN_STEP_RATIO'), 0.1);

  // 열 = ⌈√(좌석 수 × 1.6)⌉, 행 = ⌈좌석 수 ÷ 열⌉, 칸 = min(⌊폭 ÷ 열⌋, ⌊높이 ÷ 행⌋)(칸 6px 상한 없음), 시작은 남는 폭·높이의 반(내리지 않는다)
  const small = seatGrid(1_000, WIDTH, HEIGHT);
  nearGrid(small, { seatCount: 1_000, columns: 40, rows: 25, cell: 20, originX: 40, originY: 10, width: WIDTH, height: HEIGHT }, '좌석 1,000');
  // 3만 석은 남는 높이 109px의 반이라 시작 세로가 54.5다(내리면 54)
  nearGrid(seatGrid(30_000, WIDTH, HEIGHT), { seatCount: 30_000, columns: 220, rows: 137, cell: 3, originX: 110, originY: 54.5, width: WIDTH, height: HEIGHT }, '좌석 3만');
  nearGrid(seatGrid(100_000, WIDTH, HEIGHT), { seatCount: 100_000, columns: 400, rows: 250, cell: 2, originX: 40, originY: 10, width: WIDTH, height: HEIGHT }, '좌석 10만');

  // [전체 보기] = {1, 0, 0}
  assert.deepEqual({ scale: FIT.scale, tx: FIT.tx, ty: FIT.ty }, { scale: 1, tx: 0, ty: 0 });
  assert.deepEqual(cameraLimits(FIT, small), { atFit: true, atMax: false });

  // 가장 큰 배율 = 좌석 64px ÷ 칸
  near(maxScale(small), 3.2, '좌석 1,000 가장 큰 배율');
  near(maxScale(seatGrid(30_000, WIDTH, HEIGHT)), 64 / 3, '좌석 3만 가장 큰 배율');
  near(maxScale(seatGrid(100_000, WIDTH, HEIGHT)), 32, '좌석 10만 가장 큰 배율');

  // 그림 가운데(440, 260) 기준 [+]를 거듭하면 1.5 → 2.25 → 3.2(1.5³ = 3.375가 아니라 한계)
  const zoomIn = [1.5, 2.25, 3.2];
  let camera = FIT;
  zoomIn.forEach((scale, i) => {
    camera = zoomCamera(camera, 1.5, 440, 260, small);
    near(camera.scale, scale, `[+] ${i + 1}번째 배율`);
    assert.deepEqual(cameraLimits(camera, small), { atFit: false, atMax: i === zoomIn.length - 1 }, `[+] ${i + 1}번째 한계`);
  });
  // 한계에서 한 번 더 눌러도 그대로다
  near(zoomCamera(camera, 1.5, 440, 260, small).scale, 3.2, '한계에서 [+]');

  // [−]를 거듭하면 2.1333… → 1.4222… → 1에서 멈추고 그때 카메라는 전체 보기 {1, 0, 0}이다
  const zoomOut = [3.2 / 1.5, 3.2 / 1.5 / 1.5, 1];
  zoomOut.forEach((scale, i) => {
    camera = zoomCamera(camera, 1 / 1.5, 440, 260, small);
    near(camera.scale, scale, `[−] ${i + 1}번째 배율`);
    assert.deepEqual(cameraLimits(camera, small), { atFit: i === zoomOut.length - 1, atMax: false }, `[−] ${i + 1}번째 한계`);
  });
  nearCamera(camera, { scale: 1, tx: 0, ty: 0 }, '끝까지 축소');
  // 전체 보기보다 작게 축소하지 않는다
  nearCamera(zoomCamera(camera, 1 / 1.5, 440, 260, small), { scale: 1, tx: 0, ty: 0 }, '전체 보기에서 [−]');
});

test('LCH-220 ㉒ 확대 기준점은 그 자리를 두고 옮기기는 배치 밖 빈 곳이 보이지 않게 묶이며 누르면 그 자리가 가운데로 온다', () => {
  const seatGrid = need('seatGrid');
  const zoomCamera = need('zoomCamera');
  const panCamera = need('panCamera');
  const centerCamera = need('centerCamera');
  const wheelFactor = need('wheelFactor');
  const FIT = needValue('FIT_CAMERA');
  const small = seatGrid(1_000, WIDTH, HEIGHT);

  // 기준점 (300, 200) 아래 그림 점이 그대로다: 화면 = 그림 × 배율 + 이동 → 300 = 300 × 1.5 − 150
  nearCamera(zoomCamera(FIT, 1.5, 300, 200, small), { scale: 1.5, tx: -150, ty: -100 }, '기준점 (300, 200)');
  // 기준점 (0, 0)이면 이동 (0, 0)이지만 격자 왼쪽 위(40 × 1.5, 10 × 1.5)가 화면 (0, 0)에 오도록 묶인다
  nearCamera(zoomCamera(FIT, 1.5, 0, 0, small), { scale: 1.5, tx: -60, ty: -15 }, '기준점 (0, 0)');
  // 그림 가운데 기준 1.5배
  const c1 = zoomCamera(FIT, 1.5, 440, 260, small);
  nearCamera(c1, { scale: 1.5, tx: -220, ty: -130 }, '가운데 기준 1.5배');

  // 옮기기 묶기: 격자 상자 40~840 × 10~510을 1.5배 하면 그림보다 크므로 이동은 가로 [880 − 1,260, −60], 세로 [520 − 765, −15]
  near(panCamera(c1, 1_000, 0, small).tx, -60, '오른쪽으로 크게 옮김');
  near(panCamera(c1, -1_000, 0, small).tx, -380, '왼쪽으로 크게 옮김');
  near(panCamera(c1, 0, 1_000, small).ty, -15, '아래로 크게 옮김');
  near(panCamera(c1, 0, -1_000, small).ty, -245, '위로 크게 옮김');
  // 한계 안의 옮기기는 그대로 더한다
  nearCamera(panCamera(c1, 30, -40, small), { scale: 1.5, tx: -190, ty: -170 }, '한계 안 옮김');

  // 좌석 5만 격자(열 283·행 177·칸 2·시작 (157, 83))는 배율 1.2에서도 내용(679.2 × 424.8)이 그림보다 작아 늘 가운데다
  const large = seatGrid(50_000, WIDTH, HEIGHT);
  nearGrid(large, { seatCount: 50_000, columns: 283, rows: 177, cell: 2, originX: 157, originY: 83, width: WIDTH, height: HEIGHT }, '좌석 5만');
  const centered = { scale: 1.2, tx: -88, ty: -52 };
  const c12 = zoomCamera(FIT, 1.2, 0, 0, large);
  nearCamera(c12, centered, '5만 1.2배(기준점 왼쪽 위)');
  nearCamera(zoomCamera(FIT, 1.2, 800, 500, large), centered, '5만 1.2배(기준점 오른쪽 아래)');
  nearCamera(panCamera(c12, 500, -300, large), centered, '5만 1.2배 옮김');
  nearCamera(panCamera(c12, -1_000, 1_000, large), centered, '5만 1.2배 반대로 옮김');

  // 누르면 그 자리 아래 그림 점((500 + 220) ÷ 1.5, (300 + 130) ÷ 1.5) = (480, 286.67)이 그림 가운데(440, 260)로 온다
  nearCamera(centerCamera(c1, 500, 300, small), { scale: 1.5, tx: -280, ty: -170 }, '누른 자리를 가운데로');
  // 가운데로 옮겨도 묶는다: 오른쪽 아래 끝을 누르면 이동 한계에서 멈춘다
  nearCamera(centerCamera(c1, 870, 510, small), { scale: 1.5, tx: -380, ty: -245 }, '오른쪽 아래 끝을 누름');
  // 전체 보기에서는 누르기가 아무것도 바꾸지 않는다
  nearCamera(centerCamera(FIT, 100, 100, small), { scale: 1, tx: 0, ty: 0 }, '전체 보기에서 누름');

  // 휠: min(2, max(0.5, e^(−0.002 × px))), 줄 단위(deltaMode 1)는 한 줄 16px(소비자 웹 좌석 화면과 같은 식)
  near(wheelFactor(-100, 0), Math.exp(0.2), '휠 위 100px');
  near(wheelFactor(100, 0), Math.exp(-0.2), '휠 아래 100px');
  near(wheelFactor(3, 1), Math.exp(-0.096), '휠 아래 3줄');
  near(wheelFactor(-1_000, 0), 2, '휠 위 1,000px(상한)');
  near(wheelFactor(1_000, 0), 0.5, '휠 아래 1,000px(하한)');
  near(wheelFactor(0, 0), 1, '휠 0');
});

/** 시험 안의 셈: 좌석마다 버리지 않은(keep 1) 첫 사건의 구역, 없으면 −1(정본 §2.1 '좌석맵 replay 변형'의 그리기) */
function firstSections(columns, keep, seatCount) {
  const out = new Int32Array(seatCount).fill(-1);
  for (let i = 0; i < columns.t_ms.length; i += 1) {
    const seat = columns.seat[i];
    if (keep[i] !== 1 || seat === NO_SEAT || seat >= seatCount || out[seat] !== -1) continue;
    out[seat] = columns.section[i];
  }
  return out;
}

test('LCH-220 ㉓ 상자는 칸 가운데가 든 좌석의 첫 사건 구역을 고르고 구역 있는 좌석이 없으면 조건을 바꾸지 않으며 조건 밖 좌석은 흐리다', () => {
  // 시험 데이터를 먼저 본다(빈 결과가 통과로 새지 않게)
  const rows = [
    { t_ms: -5, kind: KIND.HOLD_TRY, seat: 3, section: 1, result: RESULT.HELD, session: 1 }, // keep 0
    { t_ms: 0, kind: KIND.HOLD_TRY, seat: 3, section: 2, result: RESULT.CONFLICT, session: 2 }, // 좌석 3의 첫 사건
    { t_ms: 1, kind: KIND.PAY_TRY, seat: 3, section: 0, session: 2 }, // 둘째 사건은 보지 않는다
    { t_ms: 2, kind: KIND.HOLD_TRY, seat: 5, section: 1, result: RESULT.HELD, session: 3 },
    { t_ms: 3, kind: KIND.QUEUE_ENTER, section: 2, session: 4 }, // 좌석 없음
  ];
  const keep = Uint8Array.from([0, 1, 1, 1, 1]);
  const columns = columnsFromRows(rows);
  const expectedSections = [-1, -1, -1, 2, -1, 1, -1, -1];
  assert.deepEqual(Array.from(firstSections(columns, keep, 8)), expectedSections, '시험 안의 셈');
  // 모든 사건 구역의 합집합이나 keep을 무시한 셈과 달라야 비교가 뜻이 있다
  assert.notDeepEqual(Array.from(firstSections(columns, new Uint8Array(5).fill(1), 8)), expectedSections);

  const seatGrid = need('seatGrid');
  const seatsInBox = need('seatsInBox');
  const seatSections = need('seatSections');
  const sectionsInBox = need('sectionsInBox');
  const dimmedSeats = need('dimmedSeats');
  const zoomCamera = need('zoomCamera');
  const FIT = needValue('FIT_CAMERA');

  // 좌석의 구역 = keep 1이고 좌석이 있는 첫 행의 section(좌석 3 → 2, 좌석 5 → 1, 나머지 −1)
  const sections = seatSections(columns, keep, 8);
  assert.ok(sections instanceof Int32Array, 'seatSections는 Int32Array를 낸다');
  assert.deepEqual(Array.from(sections), expectedSections);
  assert.deepEqual(Array.from(keep), [0, 1, 1, 1, 1], 'seatSections가 받은 keep을 바꿨다');

  // 좌석 1,000·전체 보기에서 좌석 k의 칸 가운데는 (50 + 20 × (k mod 40), 20 + 20 × ⌊k ÷ 40⌋)
  const grid = seatGrid(1_000, WIDTH, HEIGHT);
  // 가로 50·세로 20(좌석 0의 가운데)은 시작이라 들고, 가로 70(좌석 1)·세로 40(좌석 40)은 끝이라 빠진다
  assert.deepEqual(seatsInBox(grid, FIT, { x0: 50, y0: 20, x1: 70, y1: 40 }), [0]);
  assert.deepEqual(seatsInBox(grid, FIT, { x0: 70, y0: 40, x1: 50, y1: 20 }), [0], '두 모서리를 바꿔도 같다');
  assert.deepEqual(seatsInBox(grid, FIT, { x0: 49.9, y0: 19.9, x1: 50, y1: 20 }), [], '가운데가 끝에 놓이면 빠진다');
  assert.deepEqual(seatsInBox(grid, FIT, { x0: 2, y0: 100, x1: 30, y1: 400 }), [], '격자 밖 왼쪽 여백');
  // 칸이 상자에 일부만 걸친 좌석은 넣지 않는다: 가로 55~85는 좌석 0·1의 칸에 걸치지만 가운데는 좌석 1(70)만 든다
  assert.deepEqual(seatsInBox(grid, FIT, { x0: 55, y0: 15, x1: 85, y1: 25 }), [1]);
  // 가운데 기준 1.5배 {1.5, −220, −130}에서 화면 (455, 260)은 그림 (450, 260) = 좌석 500(열 20·행 12)의 칸 가운데
  const c1 = zoomCamera(FIT, 1.5, 440, 260, grid);
  assert.deepEqual(seatsInBox(grid, c1, { x0: 455, y0: 260, x1: 456, y1: 261 }), [500]);
  assert.deepEqual(seatsInBox(grid, c1, { x0: 454, y0: 259, x1: 455, y1: 260 }), [], '같은 자리의 1px 앞 상자');

  // sectionsInBox: 시험 안의 구역 배열(행 0은 구역 없음, 행 1부터 열 0~19는 구역 5·열 20~39는 구역 3)
  const shaped = Int32Array.from({ length: 1_000 }, (_, k) => (k < 40 ? -1 : k % 40 < 20 ? 5 : 3));
  assert.equal(sectionsInBox(grid, FIT, { x0: 45, y0: 12, x1: 130, y1: 28 }, shaped), null, '구역 −1 좌석만 든 상자');
  assert.equal(sectionsInBox(grid, FIT, { x0: 2, y0: 100, x1: 30, y1: 400 }, shaped), null, '좌석이 없는 상자');
  assert.deepEqual(sectionsInBox(grid, FIT, { x0: 405, y0: 32, x1: 485, y1: 48 }, shaped), [3, 5], '두 구역에 걸친 상자는 오름차순·겹침 없이');
  assert.deepEqual(sectionsInBox(grid, FIT, { x0: 45, y0: 12, x1: 85, y1: 48 }, shaped), [5], '구역 없는 좌석은 빼고 센다');

  // 작은 합성 파일(SMALL과 같은 값으로 생성): 격자 행 8~9·열 0~10을 덮는 상자 = 좌석 320~330(구역 0)·360~370(구역 1)
  const scenario = generateScenario({ ...defaultParams('concert', 'fx-220-small'), ...SMALL });
  const smallKeep = new Uint8Array(scenario.columns.t_ms.length).fill(1);
  const smallSections = firstSections(scenario.columns, smallKeep, SMALL.seats);
  const boxSeats = [...Array.from({ length: 11 }, (_, i) => 320 + i), ...Array.from({ length: 11 }, (_, i) => 360 + i)];
  const boxExpected = [...new Set(boxSeats.map((seat) => smallSections[seat]))].sort((a, b) => a - b);
  assert.deepEqual(boxExpected, [0, 1], '시험 안의 셈: 상자 안 좌석의 첫 사건 구역');
  assert.deepEqual(Array.from(seatSections(scenario.columns, smallKeep, SMALL.seats)), Array.from(smallSections), '작은 합성 파일의 좌석 구역 = 시험 안의 셈');
  const smallBox = { x0: 45, y0: 175, x1: 265, y1: 215 };
  assert.deepEqual(seatsInBox(grid, FIT, smallBox), boxSeats);
  assert.deepEqual(sectionsInBox(grid, FIT, smallBox, seatSections(scenario.columns, smallKeep, SMALL.seats)), boxExpected);

  // 흐림: 조건이 없으면 모두 0, 빈 배열(어느 구역도 아님)이면 모두 1, [5]면 구역이 5가 아닌 좌석(−1 포함)만 1
  const none = dimmedSeats(shaped, undefined);
  assert.ok(none instanceof Uint8Array, 'dimmedSeats는 Uint8Array를 낸다');
  assert.deepEqual(Array.from(none), new Array(1_000).fill(0));
  assert.deepEqual(Array.from(dimmedSeats(shaped, [])), new Array(1_000).fill(1));
  const onlyFive = Array.from(shaped, (section) => (section === 5 ? 0 : 1));
  assert.equal(onlyFive.filter((v) => v === 1).length, 40 + 960 / 2, '시험 안의 셈: 구역 없는 40석 + 구역 3인 480석');
  assert.deepEqual(Array.from(dimmedSeats(shaped, [5])), onlyFive);
  assert.deepEqual(Array.from(dimmedSeats(Int32Array.from([-1, 0, 1, 2]), [0, 2])), [1, 0, 1, 0]);
});

/** IDLE_GESTURE부터 입력을 차례로 넣고 입력마다 나온 명령을 모은다 */
function runGesture(seatGesture, start, inputs, mode) {
  let state = start;
  return inputs.map((input) => {
    const result = seatGesture(state, input, mode);
    assert.ok(Array.isArray(result.commands), `${input.type} 입력의 명령 목록이 배열이 아니다`);
    state = result.state;
    return result.commands;
  });
}

const down = (id, x, y) => ({ type: 'down', id, x, y });
const move = (id, x, y) => ({ type: 'move', id, x, y });
const up = (id, x, y) => ({ type: 'up', id, x, y });
const cancel = (id, x, y) => ({ type: 'cancel', id, x, y });
const box = (x0, y0, x1, y1) => ({ x0, y0, x1, y1 });

test('LCH-220 ㉔ 좌석맵 몸짓은 움직임 4px 안쪽이 누르기이고 넘으면 상자나 옮기기이며 두 손가락은 핀치다', () => {
  const seatGesture = need('seatGesture');
  const IDLE = needValue('IDLE_GESTURE');
  const idlePointers = IDLE.pointers.size;
  assert.equal(idlePointers, 0, '처음 몸짓 상태에 포인터가 없다');
  const run = (inputs, mode) => runGesture(seatGesture, IDLE, inputs, mode);

  // 상자 모드: 가로·세로 모두 4px 이하인 동안은 명령이 없고 떼면 누른 점의 누르기
  assert.deepEqual(run([down(1, 10, 10), move(1, 14, 14), up(1, 14, 14)], 'box'), [[], [], [{ type: 'press', x: 10, y: 10 }]]);
  // 가로 5px을 넘으면 상자 미리보기(시작 ~ 지금 점), 떼면 같은 상자이고 누르기는 없다
  assert.deepEqual(run([down(1, 10, 10), move(1, 15, 10), up(1, 15, 10)], 'box'), [
    [],
    [{ type: 'preview', box: box(10, 10, 15, 10) }],
    [{ type: 'box', box: box(10, 10, 15, 10) }],
  ]);
  // 한 번 넘으면 4px 안쪽으로 돌아와도 상자다(뗀 점까지)
  assert.deepEqual(run([down(1, 10, 10), move(1, 15, 10), move(1, 12, 10), up(1, 12, 10)], 'box'), [
    [],
    [{ type: 'preview', box: box(10, 10, 15, 10) }],
    [{ type: 'preview', box: box(10, 10, 12, 10) }],
    [{ type: 'box', box: box(10, 10, 12, 10) }],
  ]);
  // 세로만 5px 움직여도 넘은 것이다
  assert.deepEqual(run([down(1, 10, 10), move(1, 10, 15), up(1, 10, 15)], 'box'), [
    [],
    [{ type: 'preview', box: box(10, 10, 10, 15) }],
    [{ type: 'box', box: box(10, 10, 10, 15) }],
  ]);

  // 옮기기 모드(휴대폰): 넘은 첫 움직임은 시작과의 차, 그다음은 앞 점과의 차, 떼면 명령이 없다
  assert.deepEqual(run([down(1, 10, 10), move(1, 13, 11), move(1, 15, 10), move(1, 20, 12), up(1, 20, 12)], 'pan'), [
    [],
    [],
    [{ type: 'pan', dx: 5, dy: 0 }],
    [{ type: 'pan', dx: 5, dy: 2 }],
    [],
  ]);
  // 옮기기 모드에서도 넘지 않고 떼면 누르기
  assert.deepEqual(run([down(1, 30, 40), move(1, 33, 36), up(1, 33, 36)], 'pan'), [[], [], [{ type: 'press', x: 30, y: 40 }]]);

  // 두 손가락: 가운데 (150, 100) → (200, 100)의 차가 옮기기, 거리 100 → 200의 비가 지금 가운데 기준 확대
  assert.deepEqual(run([down(1, 100, 100), down(2, 200, 100), move(2, 300, 100), up(2, 300, 100), up(1, 100, 100)], 'box'), [
    [],
    [],
    [
      { type: 'pan', dx: 50, dy: 0 },
      { type: 'zoom', factor: 2, x: 200, y: 100 },
    ],
    [],
    [],
  ]);
  // 상자를 그리던 중 둘째 손가락이 닿으면 상자를 취소하고, 다 떼도 상자·누르기가 없다. 셋째 손가락은 명령이 없다
  assert.deepEqual(
    run([down(1, 10, 10), move(1, 30, 30), down(2, 100, 100), down(3, 500, 500), move(3, 600, 600), up(3, 600, 600), up(2, 100, 100), up(1, 30, 30)], 'box'),
    [[], [{ type: 'preview', box: box(10, 10, 30, 30) }], [{ type: 'preview', box: null }], [], [], [], [], []],
  );
  // 핀치 뒤 다 떼면 다음 몸짓은 처음부터다(누르기가 다시 된다)
  assert.deepEqual(run([down(1, 100, 100), down(2, 200, 100), up(2, 200, 100), up(1, 100, 100), down(1, 50, 50), up(1, 50, 50)], 'box'), [
    [],
    [],
    [],
    [],
    [],
    [{ type: 'press', x: 50, y: 50 }],
  ]);

  // cancel은 그리던 상자가 있으면 미리보기를 지우고 그 포인터를 지운다(그 뒤 같은 포인터를 떼도 상자가 없다)
  assert.deepEqual(run([down(1, 10, 10), move(1, 30, 30), cancel(1, 30, 30), up(1, 30, 30), down(1, 60, 60), up(1, 60, 60)], 'box'), [
    [],
    [{ type: 'preview', box: box(10, 10, 30, 30) }],
    [{ type: 'preview', box: null }],
    [],
    [],
    [{ type: 'press', x: 60, y: 60 }],
  ]);
  // 상자를 그리지 않던 cancel은 명령이 없고, 그 뒤 떼도 누르기가 없다
  assert.deepEqual(run([down(1, 10, 10), cancel(1, 10, 10), up(1, 10, 10)], 'box'), [[], [], []]);

  // 몸짓 계산은 받은 상태를 바꾸지 않는다(처음 상태를 여러 번 써도 같다)
  assert.equal(IDLE.pointers.size, 0, 'IDLE_GESTURE의 포인터가 바뀌었다');
  assert.equal(IDLE.start, null, 'IDLE_GESTURE의 시작점이 바뀌었다');
});

// ─── 3차-나(LCH-220 ㉕·㉖): 레이어 [상태]의 경합 표시와 [경합]·[이탈]의 값·단계 ───
// 정본: docs/features/forensic-replay.md §3.4 '레이어 값'(경합 표시 앞뒤 1초 양 끝 포함, [경합] 재생 시각까지 CONFLICT 홀드 시도 수,
// [이탈] 체크포인트와 같은 좌석 상태 바꾸기로 센 끝난 홀드 기준 비율, 단계와 이름). 계획 §18.3 ㉕·㉖·§18.4 레이어 함수 모양.
// 기대값은 이 시험 안의 전 행 셈이다. 사건 종류 값은 정본 §4.1 표(HOLD_TRY 2·HOLD_END 3·PAY_TRY 4·SALE 5·PAY_FAIL 6)에서 쓴다.
const EV = { HOLD_TRY: 2, HOLD_END: 3, PAY_TRY: 4, SALE: 5, PAY_FAIL: 6 };
// 정본 §3.4 '레이어 값'의 단계 이름
const CONFLICT_LABELS = ['경합 없음', '경합 1회', '경합 2~3회', '경합 4회 이상'];
const ABANDON_LABELS = ['끝난 홀드 없음', '이탈 50% 미만', '이탈 50% 이상 90% 미만', '이탈 90% 이상'];
// 작은 합성 파일에서 견줄 재생 시각 다섯 곳(계획 §18.3 ㉕·㉖): 로비 처음·판매 시작 1ms 앞·판매 시작·가운데·시간창 끝
const PLAYHEADS = [-600_000, -1, 0, 60_000, 120_000];

/** 시험 행을 시각 차례로 놓고 keep을 같은 차례로 맞춘다(행마다 keep 값을 함께 적는다) */
function layerColumns(rows) {
  const sorted = rows.map((row, i) => ({ row, i })).sort((a, b) => a.row.t_ms - b.row.t_ms || a.i - b.i);
  return {
    columns: columnsFromRows(sorted.map(({ row }) => {
      const { keep: _keep, ...rest } = row;
      return rest;
    })),
    keep: Uint8Array.from(sorted.map(({ row }) => (row.keep === 0 ? 0 : 1))),
  };
}

const isConflict = (columns, keep, i, seatCount) =>
  keep[i] === 1 && columns.kind[i] === EV.HOLD_TRY && columns.result[i] === RESULT.CONFLICT && columns.seat[i] !== NO_SEAT && columns.seat[i] < seatCount;

/** 시험 안의 셈: 재생 시각 앞뒤 1초(양 끝 포함) 안에 CONFLICT 홀드 시도가 있는 좌석 1 */
function marksOf(columns, keep, seatCount, playhead) {
  const out = new Array(seatCount).fill(0);
  for (let i = 0; i < columns.t_ms.length; i += 1) {
    if (isConflict(columns, keep, i, seatCount) && Math.abs(columns.t_ms[i] - playhead) <= 1_000) out[columns.seat[i]] = 1;
  }
  return out;
}

/** 시험 안의 셈: 재생 시각까지(포함) CONFLICT 홀드 시도 수 */
function conflictsOf(columns, keep, seatCount, playhead) {
  const out = new Array(seatCount).fill(0);
  for (let i = 0; i < columns.t_ms.length; i += 1) {
    if (isConflict(columns, keep, i, seatCount) && columns.t_ms[i] <= playhead) out[columns.seat[i]] += 1;
  }
  return out;
}

/**
 * 시험 안의 셈(정본 §3.4 [이탈]): 재생 시각까지 keep 1 행에 체크포인트와 같은 좌석 상태 바꾸기를 처음부터 적용한다.
 * 빈 좌석 → 홀드 수, 결제 중 → 판매 수를 세고, 재생 시각에 홀드·결제 중이면 홀드 수에서 1을 뺀다. 끝난 홀드가 없으면 NaN
 */
function abandonOf(columns, keep, seatCount, playhead) {
  const EMPTY = 0;
  const HELD = 1;
  const PAYING = 2;
  const SOLD = 3;
  const state = new Array(seatCount).fill(EMPTY);
  const holds = new Array(seatCount).fill(0);
  const sales = new Array(seatCount).fill(0);
  for (let i = 0; i < columns.t_ms.length && columns.t_ms[i] <= playhead; i += 1) {
    const seat = columns.seat[i];
    if (keep[i] !== 1 || seat === NO_SEAT || seat >= seatCount) continue;
    const kind = columns.kind[i];
    if (kind === EV.HOLD_TRY && columns.result[i] === RESULT.HELD) {
      if (state[seat] === EMPTY) {
        state[seat] = HELD;
        holds[seat] += 1;
      }
    } else if (kind === EV.HOLD_END) {
      if (state[seat] === HELD) state[seat] = EMPTY;
    } else if (kind === EV.PAY_TRY) {
      if (state[seat] !== SOLD) state[seat] = PAYING;
    } else if (kind === EV.SALE) {
      if (state[seat] === PAYING) {
        state[seat] = SOLD;
        sales[seat] += 1;
      }
    } else if (kind === EV.PAY_FAIL) {
      if (state[seat] === PAYING) state[seat] = EMPTY;
    }
  }
  return holds.map((count, seat) => {
    const ended = count - (state[seat] === HELD || state[seat] === PAYING ? 1 : 0);
    return ended <= 0 ? Number.NaN : Math.max(0, ended - sales[seat]) / ended;
  });
}

const conflictStep = (count) => (count === 0 ? 0 : count === 1 ? 1 : count <= 3 ? 2 : 3);
const abandonStep = (ratio) => (Number.isNaN(ratio) ? 0 : ratio < 0.5 ? 1 : ratio < 0.9 ? 2 : 3);
const stepRows = (values, step, labels) => labels.map((label, bucket) => ({ bucket, label, count: values.filter((v) => step(v) === bucket).length }));

/** 비율 배열 견주기: NaN은 NaN끼리, 수는 1e−9 안 */
function nearRatios(actual, expected, label) {
  assert.equal(actual.length, expected.length, `${label} 길이`);
  for (let seat = 0; seat < expected.length; seat += 1) {
    if (Number.isNaN(expected[seat])) assert.ok(Number.isNaN(actual[seat]), `${label} 좌석 ${seat}: 값이 없어야(NaN) 하는데 ${actual[seat]}`);
    else near(actual[seat], expected[seat], `${label} 좌석 ${seat}`);
  }
}

const smallScenario = () => generateScenario({ ...defaultParams('concert', 'fx-220-small'), ...SMALL });

test('LCH-220 ㉕ 경합 표시는 재생 시각 앞뒤 1초 양 끝을 넣고 [경합]은 재생 시각까지의 CONFLICT 홀드 시도 수를 네 단계로 센다', () => {
  const T = 10_000;
  const conflict = (t_ms, seat, extra = {}) => ({ t_ms, kind: EV.HOLD_TRY, seat, section: 0, result: RESULT.CONFLICT, session: 1, ...extra });
  // 좌석 0은 t − 1,000, 좌석 4는 t + 1,000(끝 양쪽을 따로 둔다), 좌석 1은 t − 1,001, 좌석 5는 t + 1,001.
  // 좌석 2는 결과 HELD, 좌석 3은 keep 0, 좌석 6은 결과 LIMIT, 좌석 7은 HOLD_TRY가 아닌 결과 CONFLICT, 좌석 없음·좌석 수 밖 행도 둔다
  const { columns, keep } = layerColumns([
    conflict(T - 1_000, 0),
    conflict(T + 1_000, 4),
    conflict(T - 1_001, 1),
    conflict(T + 1_001, 5),
    conflict(T, 2, { result: RESULT.HELD }),
    conflict(T, 3, { keep: 0 }),
    conflict(T, 6, { result: RESULT.LIMIT }),
    conflict(T, 7, { kind: EV.PAY_TRY }),
    conflict(T, NO_SEAT),
    conflict(T, 99),
  ]);
  const seats = 8;
  // 시험 안의 셈을 먼저 본다(빈 결과가 통과로 새지 않게)
  assert.deepEqual(marksOf(columns, keep, seats, T), [1, 0, 0, 0, 1, 0, 0, 0], '시험 안의 셈: 재생 시각 t');
  assert.deepEqual(marksOf(columns, keep, seats, T - 1), [1, 1, 0, 0, 0, 0, 0, 0], '시험 안의 셈: t − 1ms');
  assert.deepEqual(marksOf(columns, keep, seats, T + 1), [0, 0, 0, 0, 1, 1, 0, 0], '시험 안의 셈: t + 1ms');

  const contentionMarks = need('contentionMarks');
  const conflictCounts = need('conflictCounts');
  const conflictBucket = need('conflictBucket');
  const layerRows = need('layerRows');

  const keepBefore = Array.from(keep);
  const marks = contentionMarks(columns, keep, seats, T);
  assert.ok(marks instanceof Uint8Array, 'contentionMarks는 Uint8Array를 낸다');
  // 앞뒤 1초 양 끝(t ± 1,000)은 들고 1ms 밖(t ± 1,001)은 빠진다. 결과 HELD·LIMIT, keep 0, HOLD_TRY 아닌 행은 세지 않는다
  assert.deepEqual(Array.from(marks), [1, 0, 0, 0, 1, 0, 0, 0], '재생 시각 t');
  // 재생 시각을 1ms 옮기면 양 끝이 한 칸씩 밀린다(재생 시각 뒤 1초도 넣는다)
  assert.deepEqual(Array.from(contentionMarks(columns, keep, seats, T - 1)), [1, 1, 0, 0, 0, 0, 0, 0], 't − 1ms');
  assert.deepEqual(Array.from(contentionMarks(columns, keep, seats, T + 1)), [0, 0, 0, 0, 1, 1, 0, 0], 't + 1ms');
  assert.deepEqual(Array.from(keep), keepBefore, '받은 keep을 바꾸지 않는다');

  // [경합]: 재생 시각까지(그 시각 포함). t + 1,000의 좌석 4는 재생 시각이 t + 1,000이면 들고 t + 999면 빠진다
  const counts = conflictCounts(columns, keep, seats, T + 1_000);
  assert.ok(counts instanceof Uint32Array, 'conflictCounts는 Uint32Array를 낸다');
  assert.deepEqual(Array.from(counts), [1, 1, 0, 0, 1, 0, 0, 0], '재생 시각 t + 1,000');
  assert.deepEqual(Array.from(conflictCounts(columns, keep, seats, T + 999)), [1, 1, 0, 0, 0, 0, 0, 0], '재생 시각 t + 999');
  assert.deepEqual(Array.from(conflictCounts(columns, keep, seats, T + 1_001)), [1, 1, 0, 0, 1, 1, 0, 0], '재생 시각 t + 1,001');
  // 한 좌석의 여러 번은 더한다
  const many = layerColumns([0, 1, 2, 3, 4].map((t) => conflict(t, 0)));
  assert.deepEqual(Array.from(conflictCounts(many.columns, many.keep, 2, 2)), [3, 0]);
  assert.deepEqual(Array.from(conflictCounts(many.columns, many.keep, 2, 4)), [5, 0]);

  // 단계: 없음(0)·1회·2~3회·4회 이상(정본 §3.4 [가정])
  assert.deepEqual([0, 1, 2, 3, 4, 100].map((n) => conflictBucket(n)), [0, 1, 2, 2, 3, 3]);

  // 작은 합성 파일: 재생 시각 다섯 곳에서 두 배열이 시험 안의 전 행 셈과 같다
  const scenario = smallScenario();
  const all = new Uint8Array(scenario.columns.t_ms.length).fill(1);
  // 시간창 끝의 단계 분포는 계획 §18 머리에 잰 값(0회 368·1회 342·2~3회 258·4회 이상 32)과 같다(시험 안의 셈 확인)
  assert.deepEqual(
    stepRows(conflictsOf(scenario.columns, all, SMALL.seats, 120_000), conflictStep, CONFLICT_LABELS).map((row) => row.count),
    [368, 342, 258, 32],
    '시험 안의 셈: 시간창 끝 단계 분포',
  );
  assert.ok(marksOf(scenario.columns, all, SMALL.seats, 60_000).some((v) => v === 1), '시험 안의 셈: T+01:00에 경합 표시 좌석이 있다');
  assert.notDeepEqual(conflictsOf(scenario.columns, all, SMALL.seats, 60_000), conflictsOf(scenario.columns, all, SMALL.seats, 120_000), '시험 안의 셈: 재생 시각이 다르면 값이 다르다');
  for (const playhead of PLAYHEADS) {
    assert.deepEqual(Array.from(contentionMarks(scenario.columns, all, SMALL.seats, playhead)), marksOf(scenario.columns, all, SMALL.seats, playhead), `경합 표시 ${playhead}`);
    assert.deepEqual(Array.from(conflictCounts(scenario.columns, all, SMALL.seats, playhead)), conflictsOf(scenario.columns, all, SMALL.seats, playhead), `[경합] ${playhead}`);
  }
  // keep 0인 행은 세지 않는다(다섯 행마다 하나를 버린 keep)
  const sparse = Uint8Array.from({ length: scenario.columns.t_ms.length }, (_, i) => (i % 5 === 0 ? 0 : 1));
  assert.notDeepEqual(conflictsOf(scenario.columns, sparse, SMALL.seats, 120_000), conflictsOf(scenario.columns, all, SMALL.seats, 120_000), '시험 안의 셈: keep이 값을 바꾼다');
  assert.deepEqual(Array.from(conflictCounts(scenario.columns, sparse, SMALL.seats, 120_000)), conflictsOf(scenario.columns, sparse, SMALL.seats, 120_000), '[경합] 버린 행 빼고');
  assert.deepEqual(Array.from(contentionMarks(scenario.columns, sparse, SMALL.seats, 60_000)), marksOf(scenario.columns, sparse, SMALL.seats, 60_000), '경합 표시 버린 행 빼고');

  // 단계별 좌석 수 표(이름은 정본 §3.4, 합은 좌석 수)
  const finalCounts = conflictCounts(scenario.columns, all, SMALL.seats, 120_000);
  const rows = layerRows('conflict', finalCounts);
  assert.deepEqual(rows, stepRows(conflictsOf(scenario.columns, all, SMALL.seats, 120_000), conflictStep, CONFLICT_LABELS));
  assert.equal(rows.reduce((sum, row) => sum + row.count, 0), SMALL.seats);
});

test('LCH-220 ㉖ 이탈 비율은 끝난 홀드 가운데 판매로 끝나지 않은 비율이고 진행 중인 홀드와 홀드 없는 판매는 값이 없다', () => {
  const hold = (t_ms, seat) => ({ t_ms, kind: EV.HOLD_TRY, seat, result: RESULT.HELD, session: seat + 1 });
  const ev = (t_ms, seat, kind, extra = {}) => ({ t_ms, kind, seat, session: seat + 1, ...extra });
  // 좌석마다 사건 시각 0~9의 이력(계획 §18.3 ㉖), 재생 시각 20
  const { columns, keep } = layerColumns([
    // 좌석 0: 홀드 → 홀드 끝 = 1(홀드 끝이 시각 6이라 재생 시각 5에서는 홀드 중 → 값 없음)
    hold(0, 0),
    ev(6, 0, EV.HOLD_END),
    // 좌석 1: 홀드 → 결제 시도 → 판매 = 0(결제 중인 시각 7에서는 값 없음)
    hold(1, 1),
    ev(3, 1, EV.PAY_TRY),
    ev(8, 1, EV.SALE),
    // 좌석 2: 홀드 → 결제 시도 → 결제 실패 = 1
    hold(1, 2),
    ev(2, 2, EV.PAY_TRY),
    ev(4, 2, EV.PAY_FAIL),
    // 좌석 3: 홀드 → 홀드 끝 → 다른 세션 홀드 → 결제 시도 → 판매 = 0.5
    hold(0, 3),
    ev(1, 3, EV.HOLD_END),
    { ...hold(2, 3), session: 40 },
    ev(3, 3, EV.PAY_TRY),
    ev(4, 3, EV.SALE),
    // 좌석 4: 홀드 → 홀드 끝 → 결제 시도 → 판매(결제로 넘어가며 홀드 끝을 싣는 원천) = 0
    hold(0, 4),
    ev(1, 4, EV.HOLD_END),
    ev(2, 4, EV.PAY_TRY),
    ev(3, 4, EV.SALE),
    // 좌석 5: 결제 시도 → 판매(홀드 없음) = 값 없음
    ev(0, 5, EV.PAY_TRY),
    ev(1, 5, EV.SALE),
    // 좌석 6: CONFLICT만 = 값 없음
    { ...hold(0, 6), result: RESULT.CONFLICT },
    { ...hold(1, 6), result: RESULT.CONFLICT },
    // 좌석 7: (홀드 → 홀드 끝) 두 번 + (홀드 → 결제 시도 → 판매) = 2/3
    hold(0, 7),
    ev(1, 7, EV.HOLD_END),
    hold(2, 7),
    ev(3, 7, EV.HOLD_END),
    hold(4, 7),
    ev(5, 7, EV.PAY_TRY),
    ev(6, 7, EV.SALE),
    // 좌석 8: keep 0인 홀드 끝은 없는 것으로 본다(홀드 중이라 값 없음)
    hold(0, 8),
    ev(2, 8, EV.HOLD_END, { keep: 0 }),
    // 좌석 9: 홀드 중 다른 세션의 HELD 사건은 상태를 바꾸지 않아 홀드 수가 아니다 → 홀드 1·판매 1 = 0
    hold(0, 9),
    { ...hold(1, 9), session: 50 },
    ev(2, 9, EV.PAY_TRY),
    ev(3, 9, EV.SALE),
    // 좌석 10: 사건 없음 = 값 없음
  ]);
  const seats = 11;
  const at20 = [1, 0, 1, 0.5, 0, Number.NaN, Number.NaN, 2 / 3, Number.NaN, 0, Number.NaN];
  // 시험 안의 셈을 먼저 본다
  nearRatios(abandonOf(columns, keep, seats, 20), at20, '시험 안의 셈: 재생 시각 20');
  assert.ok(Number.isNaN(abandonOf(columns, keep, seats, 5)[0]), '시험 안의 셈: 시각 5의 좌석 0은 홀드 중');
  assert.equal(abandonOf(columns, keep, seats, 6)[0], 1, '시험 안의 셈: 시각 6(홀드 끝 시각 포함)의 좌석 0');
  assert.ok(Number.isNaN(abandonOf(columns, keep, seats, 7)[1]), '시험 안의 셈: 시각 7의 좌석 1은 결제 중');
  // 홀드 없이 결제 중(좌석 5의 시각 0: 결제 시도만 반영, 홀드 수 0)도 끝난 홀드가 없다(시험 리뷰 TR6-04)
  assert.ok(Number.isNaN(abandonOf(columns, keep, seats, 0)[5]), '시험 안의 셈: 시각 0의 좌석 5는 홀드 없이 결제 중');

  const abandonRatios = need('abandonRatios');
  const abandonBucket = need('abandonBucket');
  const layerRows = need('layerRows');

  const ratios = abandonRatios(columns, keep, seats, 20);
  assert.ok(ratios instanceof Float64Array, 'abandonRatios는 Float64Array를 낸다');
  nearRatios(Array.from(ratios), at20, '재생 시각 20');
  // 재생 시각까지(포함): 좌석 0은 시각 5에 홀드 중(값 없음), 홀드 끝 시각 6부터 1이다. 좌석 1은 결제 중인 7에 값 없음, 판매 시각 8부터 0이다
  const at5 = abandonRatios(columns, keep, seats, 5);
  const at6 = abandonRatios(columns, keep, seats, 6);
  const at7 = abandonRatios(columns, keep, seats, 7);
  const at8 = abandonRatios(columns, keep, seats, 8);
  assert.ok(Number.isNaN(at5[0]), `시각 5의 좌석 0(홀드 중)은 값이 없어야 하는데 ${at5[0]}`);
  near(at6[0], 1, '시각 6의 좌석 0');
  assert.ok(Number.isNaN(at7[1]), `시각 7의 좌석 1(결제 중)은 값이 없어야 하는데 ${at7[1]}`);
  near(at8[1], 0, '시각 8의 좌석 1');
  // 홀드 없이 결제 중인 좌석은 끝난 홀드 수가 0보다 작아도 값이 없다(끝난 홀드 수 = 0일 때만 값 없음으로 두는 판을 가른다, TR6-04)
  const at0 = abandonRatios(columns, keep, seats, 0);
  assert.ok(Number.isNaN(at0[5]), `시각 0의 좌석 5(홀드 없이 결제 중)는 값이 없어야 하는데 ${at0[5]}`);
  // 재생 시각 앞의 사건만 본다: 좌석 7은 시각 3(홀드 끝 둘)에 1, 시각 5(셋째 홀드 뒤 결제 중)에 1(끝난 홀드 둘·판매 0)
  near(abandonRatios(columns, keep, seats, 3)[7], 1, '시각 3의 좌석 7');
  near(at5[7], 1, '시각 5의 좌석 7');

  // 단계: 값 없음·50% 미만·50% 이상 90% 미만·90% 이상(정본 §3.4 [가정])
  assert.deepEqual([Number.NaN, 0, 0.4999, 0.5, 0.8999, 0.9, 1].map((r) => abandonBucket(r)), [0, 1, 1, 2, 2, 3, 3]);

  // 작은 합성 파일: 재생 시각 다섯 곳에서 시험 안의 셈과 같다
  const scenario = smallScenario();
  const all = new Uint8Array(scenario.columns.t_ms.length).fill(1);
  const mid = abandonOf(scenario.columns, all, SMALL.seats, 60_000);
  assert.ok(mid.some((r) => r > 0 && r < 1), '시험 안의 셈: T+01:00에 0과 1 사이 비율이 있다');
  assert.ok(mid.some((r) => Number.isNaN(r)) && mid.some((r) => r === 0), '시험 안의 셈: 값 없음과 0이 함께 있다');
  for (const playhead of PLAYHEADS) {
    nearRatios(Array.from(abandonRatios(scenario.columns, all, SMALL.seats, playhead)), abandonOf(scenario.columns, all, SMALL.seats, playhead), `[이탈] ${playhead}`);
  }
  const sparse = Uint8Array.from({ length: scenario.columns.t_ms.length }, (_, i) => (i % 5 === 0 ? 0 : 1));
  nearRatios(Array.from(abandonRatios(scenario.columns, sparse, SMALL.seats, 120_000)), abandonOf(scenario.columns, sparse, SMALL.seats, 120_000), '[이탈] 버린 행 빼고');

  // 단계별 좌석 수 표(이름은 정본 §3.4, 합은 좌석 수)
  const expectedRows = stepRows(abandonOf(scenario.columns, all, SMALL.seats, 120_000), abandonStep, ABANDON_LABELS);
  assert.ok(expectedRows.every((row) => row.count > 0), '시험 안의 셈: 시간창 끝에 네 단계가 모두 있다');
  const rows = layerRows('abandon', abandonRatios(scenario.columns, all, SMALL.seats, 120_000));
  assert.deepEqual(rows, expectedRows);
  assert.equal(rows.reduce((sum, row) => sum + row.count, 0), SMALL.seats);
});
