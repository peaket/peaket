// 행 단위 편집(ADR-0608 결정 3). 손으로 옮긴 차이와 빈자리가 남는지, 옛 배치도 그대로 고쳐지는지를 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fillSection } from './fill.ts';
import { addRow, bendRow, editRows, numberRow, renameRow, resizeRow, rowDepth, rowShapeOf, rowSpacing, spaceRow, wholeRowsOf } from './row-edit.ts';

const STAGE = [{ kind: 'RECT', points: [[1500, 0], [2500, 0], [2500, 300], [1500, 300]] }];
const canvas = { width: 4000, height: 4000 };
const docOf = (seats, o = {}) => ({
  canvas, stage: STAGE, order: ['s'], priceTiers: [],
  sections: { s: { sectionId: 's', name: '가', shape: { kind: 'RECT', points: [[500, 1000], [3500, 1000], [3500, 3000], [500, 3000]] }, seats, ...o } },
});
/** 무대를 보는 곧은 행: 가운데 x=2000, y=1500, 좌석 간격 50 */
const rowSeats = (n, o = {}) => Array.from({ length: n }, (_, i) => ({ seatId: `a${i + 1}`, row: '1', number: i + 1, x: 2000 + (i - (n - 1) / 2) * 50, y: 1500, ...o }));
const REF = { sectionId: 's', row: '1' };
const applied = (doc, r) => {
  assert.ok(r.ok, r.reason);
  return { ...doc, sections: { ...doc.sections, ...r.changes } };
};
const seatsOf = (doc, row = '1') => doc.sections.s.seats.filter((x) => x.row === row);
const near = (a, b, by, what) => assert.ok(Math.abs(a - b) <= by, `${what ?? ''} ${a} ≠ ${b}`);

test('ADR-0608 SM-20 휘면 양 끝이 무대 쪽으로 오고 가운데와 좌석 간격은 그대로다. 다시 펴면 처음 자리다', () => {
  const doc = docOf(rowSeats(21));
  const bent = applied(doc, bendRow(doc, REF, 100));
  const seats = seatsOf(bent);
  assert.deepEqual([seats[10].x, seats[10].y], [2000, 1500]);
  near(seats[0].y, 1400, 1);
  near(seats[20].y, 1400, 1);
  for (let i = 1; i < seats.length; i++) near(Math.hypot(seats[i].x - seats[i - 1].x, seats[i].y - seats[i - 1].y), 50, 1.5, '간격');
  near(rowDepth(rowShapeOf(bent, REF)), 100, 1);
  const flat = applied(bent, bendRow(bent, REF, 0));
  seatsOf(flat).forEach((x, i) => {
    near(x.x, doc.sections.s.seats[i].x, 1);
    near(x.y, 1500, 1);
  });
  const away = applied(doc, bendRow(doc, REF, -100));
  near(seatsOf(away)[0].y, 1600, 1);
  assert.match(bendRow(doc, REF, 900).reason, /보다 깊게 휠 수 없습니다/);
  assert.match(bendRow(docOf(rowSeats(2)), REF, 10).reason, /3석 이상/);
  // 가운데 통로가 넓어 가운데 좌석이 없어도 휜 정도를 읽는다
  const split = docOf(rowSeats(12).map((x) => ({ ...x, x: x.x + (x.number > 6 ? 300 : -300) })));
  near(rowDepth(rowShapeOf(applied(split, bendRow(split, REF, 60)), REF)), 60, 2);
});

test('ADR-0608 SM-21 휘거나 간격을 바꿔도 손으로 옮긴 좌석의 차이, 빼낸 자리, 통로 폭이 남는다', () => {
  // 5번은 뒤로 20cm, 8번은 기둥이라 없고, 12번부터는 통로 120cm 뒤에 있다
  const seats = rowSeats(20).filter((x) => x.number !== 8).map((x) => ({ ...x, x: x.x + (x.number >= 12 ? 120 : 0), y: x.number === 5 ? 1520 : 1500 }));
  const doc = docOf(seats);
  const bent = applied(doc, bendRow(doc, REF, 80));
  const shape = rowShapeOf(bent, REF);
  const at = (n, s = shape) => s.seats.find((x) => x.seat.number === n);
  near(at(5).off, -20, 1.5, '손으로 옮긴 차이');
  near(at(9).along - at(7).along, 100, 2, '기둥 자리');
  near(at(12).along - at(11).along, 170, 2, '통로');

  const wide = applied(doc, spaceRow(doc, REF, 60));
  const by = new Map(seatsOf(wide).map((x) => [x.number, x]));
  assert.equal(by.get(2).x - by.get(1).x, 60);
  assert.equal(by.get(9).x - by.get(7).x, 120);
  assert.equal(by.get(12).x - by.get(11).x, 180);
  assert.equal(by.get(5).y, 1520);
  near((by.get(1).x + by.get(20).x) / 2, (seats[0].x + seats.at(-1).x) / 2, 1, '가운데');
});

test('ADR-0608 SM-22 채우기로 만든 곡선 행도 휜 정도를 읽어 이어서 고친다', () => {
  const { seats } = fillSection([[500, 1000], [3500, 1000], [3500, 3000], [500, 3000]], { method: 'GRID', rows: 3, seatsPerRow: 30, rowShape: 'CURVED', aisles: 0 }, STAGE, canvas);
  const doc = docOf(seats.map((x, i) => ({ ...x, seatId: `f${i}` })));
  const shape = rowShapeOf(doc, REF);
  near(1 / shape.curve.bend, Math.hypot(shape.curve.apex[0] - 2000, shape.curve.apex[1] - 150), 15, '반지름은 무대까지의 거리다');
  for (const x of shape.seats) near(x.off, 0, 1.5, '곡선 위');
  near(rowSpacing(shape), 51.5, 1);
  // 같은 깊이로 다시 휘면 움직이지 않는다
  const same = applied(doc, bendRow(doc, REF, rowDepth(shape)));
  seatsOf(same).forEach((x, i) => near(Math.hypot(x.x - seatsOf(doc)[i].x, x.y - seatsOf(doc)[i].y), 0, 1.5));
});

test('ADR-0608 SM-23 좌석 수를 늘리면 번호가 큰 쪽에 잇고, 줄이면 그쪽에서 뺀다. 휠체어석과 판매 제외는 따라가지 않는다', () => {
  const doc = docOf(rowSeats(5).map((x) => (x.number === 5 ? { ...x, tierId: 'R', wheelchair: true, unavailable: true, restrictedView: true } : x)));
  let n = 0;
  const more = applied(doc, resizeRow(doc, REF, 7, () => `new-${++n}`));
  assert.deepEqual(seatsOf(more).slice(5), [
    { seatId: 'new-1', row: '1', number: 6, x: 2150, y: 1500, tierId: 'R' },
    { seatId: 'new-2', row: '1', number: 7, x: 2200, y: 1500, tierId: 'R' },
  ]);
  assert.deepEqual(seatsOf(applied(more, resizeRow(more, REF, 3, () => 'x'))).map((x) => x.number), [1, 2, 3]);
  assert.match(resizeRow(doc, REF, 60, () => 'x').reason, /캔버스 밖/);
  assert.match(resizeRow(doc, REF, 0, () => 'x').reason, /1~500석/);
});

test('ADR-0608 SM-24 이름은 구역 안에서 겹치지 않게, 번호는 어느 쪽 끝부터든 매긴다', () => {
  const doc = docOf([...rowSeats(3), ...rowSeats(3, { row: '2', y: 1590 }).map((x) => ({ ...x, seatId: `b${x.number}` }))]);
  assert.match(renameRow(doc, REF, '2').reason, /이미 있습니다/);
  assert.equal(seatsOf(applied(doc, renameRow(doc, REF, ' A ')), 'A').length, 3);
  const reversed = applied(doc, numberRow(doc, REF, 11, true));
  assert.deepEqual(seatsOf(reversed).map((x) => [x.seatId, x.number]), [['a3', 11], ['a2', 12], ['a1', 13]]);
  assert.deepEqual(seatsOf(reversed, '2'), seatsOf(doc, '2'));
});

test('ADR-0608 SM-25 앞이나 뒤에 나란한 행을 더하고, 자리가 없으면 더하지 않는다', () => {
  const doc = docOf([...rowSeats(5), ...rowSeats(5, { row: '2', y: 1600 }).map((x) => ({ ...x, seatId: `b${x.number}` }))]);
  let n = 0;
  const id = () => `new-${++n}`;
  const front = addRow(doc, REF, 'front', id);
  assert.equal(front.row, '3');
  assert.deepEqual(seatsOf(applied(doc, front), '3').map((x) => [x.x, x.y]), rowSeats(5).map((x) => [x.x, 1400]));
  assert.match(addRow(doc, REF, 'back', id).reason, /다른 행이 있어/);
});

test('ADR-0608 SM-26 행을 통째로 고른 것만 행으로 보고, 여러 행은 모두 되거나 하나도 바뀌지 않는다', () => {
  const doc = docOf([...rowSeats(5), ...rowSeats(3, { row: '2', y: 1600 }).map((x) => ({ ...x, seatId: `b${x.number}` }))]);
  const all = new Set(doc.sections.s.seats.map((x) => x.seatId));
  assert.deepEqual(wholeRowsOf(doc, all), [REF, { sectionId: 's', row: '2' }]);
  assert.deepEqual(wholeRowsOf(doc, new Set(['a1', 'a2'])), []);
  const rows = wholeRowsOf(doc, all);
  const bent = applied(doc, editRows(doc, rows, (d, ref) => bendRow(d, ref, 20)));
  assert.deepEqual(['1', '2'].map((row) => Math.round(rowDepth(rowShapeOf(bent, { sectionId: 's', row })))), [20, 20]);
  assert.equal(editRows(doc, rows, (d, ref) => bendRow(d, ref, 50)).ok, false);
});
