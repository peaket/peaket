// 구역과 좌석 함께 움직이기(ADR-0608 결정 1, FE-T46 ③, SCR-022). 순수 함수와 저장소만 본다.
import assert from 'node:assert/strict';
import test from 'node:test';
import { moveBy, setArcOf, setRectOf, TURN_OUTSIDE_TEXT } from './section-move.ts';
import { pointInPolygon, rectParams, withArc, withRect } from './shapes.ts';
import { copySectionCmd, createEditorStore, fillManyCmd } from './store.ts';

const CANVAS = { width: 8_000, height: 6_000 };
const S1 = { kind: 'section', id: 's1' };

/** 도형 상자 안에 50cm 격자로 좌석을 채운 구역 하나와 무대 하나 */
function docOf(shape, over = {}) {
  const seats = [];
  const xs = shape.points.map((p) => p[0]);
  const ys = shape.points.map((p) => p[1]);
  for (let y = Math.min(...ys) + 25; y < Math.max(...ys); y += 90)
    for (let x = Math.min(...xs) + 25; x < Math.max(...xs); x += 50) if (pointInPolygon(shape.points, x, y)) seats.push({ seatId: `a${seats.length}`, row: `${y}`, number: seats.length + 1, x: Math.round(x), y: Math.round(y) });
  assert.ok(seats.length > 10);
  return { canvas: CANVAS, stage: [withRect({ kind: 'RECT', points: [] }, { x: 3_000, y: 0, w: 2_000, h: 500, rotation: 0 }, CANVAS)], order: ['s1'], sections: { s1: { sectionId: 's1', name: 'A', shape, label: { x: seats[0].x, y: seats[0].y }, seats, ...over } }, priceTiers: [] };
}
const rect = (x = 1_000, y = 1_000, rotation = 0) => withRect({ kind: 'RECT', points: [] }, { x, y, w: 1_200, h: 600, rotation }, CANVAS);
const arc = { cx: 4_000, cy: 1_500, innerRadius: 800, outerRadius: 1_600, startAngle: 45, endAngle: 135 };
const SHAPES = {
  사각형: rect(),
  다각형: { kind: 'POLYGON', points: [[1_000, 1_000], [2_400, 1_100], [2_200, 2_000], [900, 1_900]] },
  부채꼴: withArc({ kind: 'SECTOR', points: [] }, { ...arc, innerRadius: 0 }, CANVAS),
  '곡선 띠': withArc({ kind: 'ARC_BAND', points: [] }, arc, CANVAS),
};
const apply = (doc, edit) => {
  const store = createEditorStore(doc, 1, false);
  assert.equal(store.getState().exec(edit.cmd), true);
  return store;
};
const sec = (store) => store.getState().doc.sections.s1;
const seatsAt = (s) => s.seats.map((x) => [x.x, x.y]);

for (const [name, shape] of Object.entries(SHAPES)) {
  test(`FE-T46 ③ SM-01 ${name}을 옮기면 좌석과 라벨이 같은 만큼 가고, 되돌리기 한 번에 처음 값이다`, () => {
    const doc = docOf(shape);
    const store = apply(doc, moveBy(doc, S1, 130, -70));
    const before = doc.sections.s1;
    assert.deepEqual(sec(store).shape.points, before.shape.points.map(([x, y]) => [x + 130, y - 70]));
    assert.deepEqual(seatsAt(sec(store)), seatsAt(before).map(([x, y]) => [x + 130, y - 70]));
    assert.deepEqual(sec(store).label, { x: before.label.x + 130, y: before.label.y - 70 });
    if (shape.arc) assert.deepEqual([sec(store).shape.arc.cx, sec(store).shape.arc.cy], [shape.arc.cx + 130, shape.arc.cy - 70]);
    store.getState().undo();
    assert.deepEqual(store.getState().doc, doc);
  });
}

test('FE-T46 ③ SM-02 캔버스 끝에서는 도형과 좌석이 함께 덜 옮겨 간격이 눌리지 않는다. 도형 밖으로 나온 좌석이 먼저 닿아도 같다', () => {
  const doc = docOf(rect());
  doc.sections.s1.seats.push({ seatId: 'out', row: 'x', number: 99, x: 700, y: 1_300 });
  const store = apply(doc, moveBy(doc, S1, -5_000, 0));
  assert.equal(sec(store).seats.at(-1).x, 0);
  assert.equal(sec(store).shape.points[0][0], 300);
  assert.deepEqual(seatsAt(sec(store)), seatsAt(doc.sections.s1).map(([x, y]) => [x - 700, y]));
  // 더 갈 곳이 없으면 변경도 아니다
  assert.equal(moveBy(store.getState().doc, S1, -10, 0).cmd, null);
});

test('FE-T46 ③ SM-03 사각형을 돌리면 좌석이 도형 안에 남고 좌석 사이 거리가 그대로다(반올림 1.5cm 안)', () => {
  const doc = docOf(rect(3_000, 2_000));
  const store = apply(doc, setRectOf(doc, S1, { ...rectParams(doc.sections.s1.shape.points), rotation: 30 }));
  const s = sec(store);
  assert.equal(rectParams(s.shape.points).rotation, 30);
  assert.ok(s.seats.every((x) => pointInPolygon(s.shape.points, x.x, x.y)));
  for (let i = 1; i < s.seats.length; i++) {
    const gap = (list) => Math.hypot(list[i].x - list[i - 1].x, list[i].y - list[i - 1].y);
    assert.ok(Math.abs(gap(s.seats) - gap(doc.sections.s1.seats)) <= 1.5);
  }
  assert.ok(s.seats.every((x) => Number.isInteger(x.x) && Number.isInteger(x.y)));
  store.getState().undo();
  assert.deepEqual(store.getState().doc, doc);
});

test('FE-T46 ③ SM-04 90도를 네 번 돌리면 도형과 좌석이 제자리다', () => {
  const start = docOf(rect(3_000, 2_000));
  let doc = start;
  for (const rotation of [90, 180, -90, 0]) doc = apply(doc, setRectOf(doc, S1, { ...rectParams(doc.sections.s1.shape.points), rotation })).getState().doc;
  assert.deepEqual(doc.sections.s1.shape.points, start.sections.s1.shape.points);
  assert.deepEqual(seatsAt(doc.sections.s1), seatsAt(start.sections.s1));
});

test('FE-T46 ③ SM-05 돌려서 캔버스 밖으로 나가면 도형과 좌석을 같은 만큼 안으로 옮기고, 다 들지 않으면 까닭을 알리고 받지 않는다', () => {
  const doc = docOf(rect(100, 100));
  const s = sec(apply(doc, setRectOf(doc, S1, { ...rectParams(doc.sections.s1.shape.points), rotation: 90 })));
  assert.ok(s.shape.points.every(([x, y]) => x >= 0 && y >= 0));
  assert.ok(s.seats.every((x) => pointInPolygon(s.shape.points, x.x, x.y)));

  const low = { ...docOf(rect(100, 0)), canvas: { width: 8_000, height: 700 } };
  assert.deepEqual(setRectOf(low, S1, { ...rectParams(low.sections.s1.shape.points), rotation: 90 }), { cmd: null, refused: TURN_OUTSIDE_TEXT });
});

test('FE-T46 ③ SM-06 크기·반지름·각도를 바꾸면 좌석은 그대로다', () => {
  const box = docOf(SHAPES.사각형);
  const wide = sec(apply(box, setRectOf(box, S1, { ...rectParams(box.sections.s1.shape.points), w: 1_500 })));
  assert.equal(rectParams(wide.shape.points).w, 1_500);
  assert.deepEqual(wide.seats, box.sections.s1.seats);

  const band = docOf(SHAPES['곡선 띠']);
  for (const over of [{ outerRadius: 1_800 }, { startAngle: 60 }]) assert.deepEqual(sec(apply(band, setArcOf(band, S1, { ...arc, ...over }))).seats, band.sections.s1.seats);
});

test('FE-T46 ③ SM-07 숫자 칸으로 위치·중심을 바꿔도 좌석이 따라간다', () => {
  const box = docOf(SHAPES.사각형);
  const moved = sec(apply(box, setRectOf(box, S1, { ...rectParams(box.sections.s1.shape.points), x: 1_500 })));
  assert.deepEqual(seatsAt(moved), seatsAt(box.sections.s1).map(([x, y]) => [x + 500, y]));

  const band = docOf(SHAPES['곡선 띠']);
  const far = sec(apply(band, setArcOf(band, S1, { ...arc, cy: 2_000 })));
  assert.deepEqual(seatsAt(far), seatsAt(band.sections.s1).map(([x, y]) => [x, y + 500]));
});

test('FE-T46 ③ SM-08 무대를 옮기고 돌려도 구역은 그대로다. 바뀐 것이 없으면 변경으로 세지 않는다', () => {
  const doc = docOf(SHAPES.사각형);
  const stage = { kind: 'stage', index: 0 };
  assert.equal(apply(doc, moveBy(doc, stage, 100, 100)).getState().doc.sections.s1, doc.sections.s1);
  assert.equal(apply(doc, setRectOf(doc, stage, { ...rectParams(doc.stage[0].points), y: 1_000, rotation: 10 })).getState().doc.sections.s1, doc.sections.s1);
  assert.equal(setRectOf(doc, S1, rectParams(doc.sections.s1.shape.points)).cmd, null);
  assert.equal(moveBy(doc, S1, 0, 0).cmd, null);
});

test('FE-T46 ⑫ SM-09 잠긴 배치본은 구역 옮기기를 받지 않는다', () => {
  const doc = docOf(SHAPES.사각형);
  const store = createEditorStore(doc, 1, true);
  assert.equal(store.getState().exec(moveBy(doc, S1, 100, 0).cmd), false);
  assert.equal(store.getState().doc, doc);
});

test('ADR-0609 VT-06 구역을 돌리거나 뒤집으면 좌석이 보는 방향도 따라가고, 정하지 않은 방향은 그대로 무대 쪽이다', () => {
  const doc = docOf(rect(), { fillRule: { method: 'COUNT', targetCount: 10, facingDeg: 350 } });
  const from = rectParams(doc.sections.s1.shape.points);
  assert.equal(sec(apply(doc, setRectOf(doc, S1, { ...from, rotation: 30 }))).fillRule.facingDeg, 20);
  const mirrored = apply(doc, { cmd: copySectionCmd(doc, 's1', 's2', () => crypto.randomUUID(), 'mirror') });
  assert.equal(mirrored.getState().doc.sections.s2.fillRule.facingDeg, 190);
  const plain = docOf(rect(), { fillRule: { method: 'COUNT', targetCount: 10 } });
  assert.deepEqual(sec(apply(plain, setRectOf(plain, S1, { ...from, rotation: 30 }))).fillRule, { method: 'COUNT', targetCount: 10 });
});

test('ADR-0609 VT-07 빈 구역 모두 채우기는 되돌리기 한 번에 모두 비고, 규칙은 그대로다', () => {
  const base = docOf(rect(), { seats: [], fillRule: { method: 'COUNT', targetCount: 1 } });
  const doc = { ...base, order: ['s1', 's2'], sections: { ...base.sections, s2: { ...base.sections.s1, sectionId: 's2', name: 'B' } } };
  const seat = (seatId) => ({ seatId, row: '1', number: 1, x: 1_100, y: 1_100 });
  const store = apply(doc, { cmd: fillManyCmd(doc, new Map([['s1', [seat('a')]], ['s2', [seat('b')]]])) });
  const counts = () => ['s1', 's2'].map((id) => store.getState().doc.sections[id].seats.length);
  assert.deepEqual(counts(), [1, 1]);
  store.getState().undo();
  assert.deepEqual(counts(), [0, 0]);
  assert.deepEqual(sec(store).fillRule, { method: 'COUNT', targetCount: 1 });
});
