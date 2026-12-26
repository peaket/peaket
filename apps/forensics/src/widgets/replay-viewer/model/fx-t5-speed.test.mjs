// FX-T5 빠른 길 시험. 정본: docs/features/forensic-replay.md §2.1·§3.3~§3.5·§7.1.
// 시간은 재지 않는다(tools/web-checks/forensics/measure-fx-t5.mjs). 빠르게 하려고 만든 색인·재사용·부분 그리기가 값을 바꾸지 않는지 본다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { columnsFromRows, EVENT_KIND, NO_SEAT, RESULT } from '../../../entities/replay/model/events.ts';
import { defaultParams, generateScenario } from '../../../features/scenario/model/scenario.ts';
import { candidateModel, candidatePoints, deviceBursts, sessionPoints } from './candidate.ts';
import { candidateRequest, decodeWorkerMessage } from './chart-runtime.ts';
import { matchingRows, summarize, timelineSeries } from './crossfilter.ts';
import { denseIndex, groupedHoldTries, sessionTraits } from './row-index.ts';
import { createSeatRaster, lookOf, seatLooks } from './seat-raster.ts';
import { FIT_CAMERA, seatGrid, zoomCamera } from './seat-view.ts';

const ones = (n) => new Uint8Array(n).fill(1);

test('FX-T5 ④ 세션 값이 고정된 파일의 재사용 점이 행을 모두 훑는 길과 같다', () => {
  const { columns } = generateScenario({ ...defaultParams('sports', 'fx-t5-points'), seatCount: 1_000 });
  assert.notEqual(sessionTraits(columns), null, '생성기 파일은 세션 값이 고정돼 재사용 길을 탄다');
  const kinds = [...new Set(columns.kind)];
  for (const kind of kinds) {
    const keep = matchingRows(columns, ones(columns.t_ms.length), { kinds: [kind], toMs: 600_000 });
    const slow = sessionPoints(columns, keep);
    const model = candidateModel(columns, keep, 'SYNTHETIC');
    assert.deepEqual(model.points, candidatePoints(slow), `종류 ${kind}`);
    assert.equal(model.totalSessions, slow.length, `종류 ${kind} 세션 수`);
  }
});

test('FX-T5 ⑤ 한 세션 안에서 값이 바뀌는 파일은 재사용하지 않고 남은 행의 값을 쓴다', () => {
  const row = { kind: EVENT_KIND.HOLD_TRY, seat: 1, session: 7, result: RESULT.HELD, entropy: 0.5, first_hold_ms: 300 };
  const columns = columnsFromRows([{ ...row, t_ms: 0 }, { ...row, t_ms: 1, first_hold_ms: 200, bot_tier: 2 }]);
  assert.equal(sessionTraits(columns), null);
  const model = (keep) => candidateModel(columns, new Uint8Array(keep), 'SYNTHETIC').points;
  assert.deepEqual(model([1, 1]), [{ session: 7, x: 200, y: 0.5, bot: true }]);
  assert.deepEqual(model([1, 0]), [{ session: 7, x: 300, y: 0.5, bot: false }]);
});

test('FX-T5 ⑥ 번호가 아주 커도 자리 색인이 오름차순이고 원래 번호로 되돌아간다', () => {
  for (const values of [[5, 0, 5, 2], [4_294_967_294, 3, 4_294_967_294, 1_000_000_000], []]) {
    const { ids, index } = denseIndex(Uint32Array.from(values));
    assert.deepEqual([...ids], [...new Set(values)].sort((a, b) => a - b));
    assert.deepEqual([...index].map((k) => ids[k]), values);
  }
});

test('FX-T5 ⑦ 시각이 뒤섞인 홀드 시도도 기기 묶음마다 시각 차례로 모아 동시 시도를 센다', () => {
  const row = { kind: EVENT_KIND.HOLD_TRY, device_group: 9, result: RESULT.HELD };
  const columns = columnsFromRows([
    { ...row, t_ms: 105, seat: 1, session: 1 },
    { ...row, t_ms: 500, seat: 2, session: 2 },
    { ...row, t_ms: 100, seat: 3, session: 3 },
    { ...row, t_ms: 101, seat: NO_SEAT, session: 4 },
  ]);
  assert.deepEqual([...groupedHoldTries(columns).rows], [2, 0, 1]);
  assert.deepEqual(deviceBursts(columns, ones(4)), [{ deviceGroup: 9, sessions: 2, attempts: 2, firstAtMs: 100, lastAtMs: 105 }]);
  assert.deepEqual(deviceBursts(columns, new Uint8Array([1, 1, 0, 1])), []);
});

test('FX-T5 ⑧ 차원을 먼저 거른 keep에 시간 조건만 준 요약·막대가 한꺼번에 거른 값과 같고, 조건을 되돌리면 처음 값이다', () => {
  const { columns } = generateScenario({ ...defaultParams('sports', 'fx-t5-filter'), seatCount: 1_000 });
  const keep = ones(columns.t_ms.length);
  const bounds = { fromMs: -600_000, toMs: 1_800_000 };
  const time = { fromMs: 0, toMs: 60_000 };
  const first = summarize(columns, keep, { sections: [1], ...time });
  // 같은 목록을 고쳐 다시 주어도 앞 결과를 재사용하지 않는다
  const sections = [1];
  for (const next of [1, 2, 1]) {
    sections[0] = next;
    const filter = { sections, kinds: [EVENT_KIND.HOLD_TRY, EVENT_KIND.SALE] };
    const matched = matchingRows(columns, keep, filter);
    const expected = keep.map((_, i) => Number(columns.section[i] === next && filter.kinds.includes(columns.kind[i])));
    assert.deepEqual(matched, expected, `구역 ${next}`);
    assert.deepEqual(summarize(columns, matched, time), summarize(columns, expected, time));
    assert.deepEqual(timelineSeries(columns, matched, bounds), timelineSeries(columns, keep, bounds, filter));
  }
  assert.deepEqual(summarize(columns, keep, { sections: [1], ...time }), first);
});

test('FX-T5 ⑨ 열은 처음 한 번만 보내고, 열 없는 요청은 keep만 복사해 넘긴다', () => {
  const keep = new Uint8Array([1, 0]);
  const { message, transfer } = candidateRequest(2, 'SYNTHETIC', null, keep);
  assert.equal(message.columns, null);
  assert.notEqual(message.keep, keep);
  assert.deepEqual(transfer, [message.keep.buffer]);
  assert.deepEqual(decodeWorkerMessage(message), message);
  assert.equal(decodeWorkerMessage({ ...message, columns: undefined }), null, '열 칸이 아예 없는 메시지는 버린다');
});

test('FX-T5 ⑩ 바뀐 좌석만 베낀 그림이 처음부터 그린 그림과 화소까지 같고, 바뀐 것이 없으면 거짓이다', () => {
  const [width, height] = [88, 52];
  const grid = seatGrid(300, width, height);
  // 모양 번호와 칸 안 자리가 드러나는 가짜 칸 그림(진짜 칸 그림은 캔버스가 그린다)
  const sprite = (code, w, h) => Uint32Array.from({ length: w * h }, (_, k) => (code + 1) * 10_000 + k);
  const paint = () => {
    const pixels = new Uint32Array(width * height);
    return { pixels, raster: createSeatRaster(pixels, width, height, 7, sprite) };
  };
  const looks = (turn) =>
    seatLooks(
      Uint8Array.from({ length: 300 }, (_, k) => (k % 11 === turn ? 1 : 0)),
      Uint8Array.from({ length: 300 }, (_, k) => (k % 7 === turn ? 1 : 0)),
      Uint8Array.from({ length: 300 }, (_, k) => (k % 13 === turn ? 1 : 0)),
      [turn, 299, 500],
    );
  const kept = paint();
  const zoomed = zoomCamera(FIT_CAMERA, 3.3, 30, 20, grid);
  for (const [turn, camera] of [[0, FIT_CAMERA], [1, FIT_CAMERA], [2, zoomed], [3, zoomed], [0, FIT_CAMERA]]) {
    assert.equal(kept.raster.update(grid, camera, looks(turn)), true);
    assert.equal(kept.raster.update(grid, camera, looks(turn)), false, '같은 모양이면 다시 그리지 않는다');
    const fresh = paint();
    fresh.raster.update(grid, camera, looks(turn));
    assert.deepEqual(kept.pixels, fresh.pixels, `차례 ${turn}`);
  }
});

test('FX-T5 ⑪ 좌석 모양 번호는 상태·흐림·경합 표시·고른 영역을 서로 섞지 않는다', () => {
  const [plain, all] = seatLooks(new Uint8Array([2, 3]), new Uint8Array([0, 1]), new Uint8Array([0, 1]), [1]);
  assert.deepEqual(lookOf(plain), { value: 2, stateLayer: true, dimmed: false, marked: false, highlighted: false });
  assert.deepEqual(lookOf(all), { value: 3, stateLayer: true, dimmed: true, marked: true, highlighted: true });
  assert.deepEqual(lookOf(seatLooks(new Uint8Array([1]), new Uint8Array(1), null, [])[0]), { value: 1, stateLayer: false, dimmed: false, marked: false, highlighted: false });
});
