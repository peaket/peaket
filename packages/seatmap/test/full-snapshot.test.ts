// 전체 스냅샷을 구역마다 따로 견주는 규칙(SR-03, ADR-0514 결정 2, docs/frontend.md §5.2, FE-T11). 엔진만 돌린다. Worker를 거친 경우는 seat-refresh.test.ts에 있다.
// 구역 하나를 15석으로 두어 비트맵에서 구역 경계가 바이트 가운데에 걸리게 한다(구역을 바이트 단위로 자르는 결함을 잡는다).
import { describe, expect, it } from 'vitest';
import { SeatMapEngine } from '../src/engine';
import { seatStyle } from '../src/paint';
import { decodeFrame, decodeSnapshot, STATE } from '../src/wire';
import { encodeDelta, encodeSnapshot, fakeCtx, makeLayout } from './fixtures';

const SECTIONS = [0, 1, 2, 3];
const SEATS = 15;
const EPOCH = 3;
const { AVAILABLE, HELD, SOLD, UNAVAILABLE } = STATE;

/** 구역마다 점유한 좌석(구역 안 거리)으로 전체 스냅샷을 만든다 */
function fullSnapshot(o: { seatEpoch?: number; versions: number[]; taken: number[][] }) {
  const occupied = SECTIONS.flatMap((s) => Array.from({ length: SEATS }, (_, i) => o.taken[s]!.includes(i)));
  return encodeSnapshot({ layoutVersion: 3, seatEpoch: o.seatEpoch ?? EPOCH, sections: o.versions.map((v, s) => [s, v] as [number, number]), occupied });
}

/** 세대 3, 구역마다 번호 5, 좌석 0만 점유인 엔진 */
function engine(bitmaps?: ConstructorParameters<typeof SeatMapEngine>[0]['bitmaps']) {
  const e = new SeatMapEngine({ ctx: fakeCtx(), width: 600, height: 400, dpr: 1, theme: 'light', bitmaps });
  e.load(makeLayout({ sections: 4, rows: 3, perRow: 5, jitter: false }), fullSnapshot({ versions: [5, 5, 5, 5], taken: [[0], [0], [0], [0]] }));
  return e;
}

/** 다음 번호의 변경분 하나를 반영한다 */
function delta(e: SeatMapEngine, section: number, version: number, changes: Array<[number, number]>) {
  const frame = decodeFrame(encodeDelta({ seatEpoch: EPOCH, sections: [{ index: section, version, changes }] }));
  if (frame.type !== 'delta') throw new Error('변경분 프레임이 아니다');
  expect(e.applyDelta(frame)).toEqual({ kind: 'apply', sections: [section], resync: [], dropped: [] });
}

/** 구역 하나의 좌석 상태. 적지 않은 좌석은 가능이다 */
const seats = (marked: Record<number, number>) => Array.from({ length: SEATS }, (_, i) => marked[i] ?? AVAILABLE);
const stateOf = (e: SeatMapEngine, section: number) => [...e.state.subarray(section * SEATS, (section + 1) * SEATS)];
const everything = (e: SeatMapEngine) => ({ state: [...e.state], mine: [...e.mine], versions: [...e.versions.version], seatEpoch: e.versions.seatEpoch });

describe('FE-T11 SR-03 전체 스냅샷은 구역마다 따로 견준다', () => {
  it('[FE-T11] SR-03 ① 번호가 섞이면 낡은 구역만 그대로 두고, 같은 번호·새 번호인 구역은 스냅샷 값과 번호가 된다', () => {
    // 낡은 구역이 처음·가운데·끝 어디에 있어도 같다
    for (const stale of SECTIONS) {
      const e = engine();
      // 낡은 구역은 변경분이 스냅샷보다 먼저 와 번호가 6이다
      delta(e, stale, 6, [[2, HELD], [3, SOLD]]);
      const [same, newer, freed] = SECTIONS.filter((s) => s !== stale) as [number, number, number];
      const versions = [5, 5, 5, 5];
      versions[newer] = 7;
      versions[freed] = 6;
      const taken: number[][] = [[], [], [], []];
      taken[stale] = [4, 14];
      taken[same] = [1, 14];
      taken[newer] = [0, 7];
      expect(e.applyFullSnapshot(decodeSnapshot(fullSnapshot({ versions, taken }))), `낡은 구역 ${stale}`).toBe(true);
      expect(stateOf(e, stale), `낡은 구역 ${stale}`).toEqual(seats({ 0: UNAVAILABLE, 2: HELD, 3: SOLD }));
      expect(stateOf(e, same), `같은 번호 구역 ${same}`).toEqual(seats({ 1: UNAVAILABLE, 14: UNAVAILABLE }));
      expect(stateOf(e, newer), `새 번호 구역 ${newer}`).toEqual(seats({ 0: UNAVAILABLE, 7: UNAVAILABLE }));
      expect(stateOf(e, freed), `모두 풀린 구역 ${freed}`).toEqual(seats({}));
      const known = [...versions];
      known[stale] = 6;
      expect([...e.versions.version]).toEqual(known);
      expect(e.versions.seatEpoch).toBe(EPOCH);
    }
  });

  it('[FE-T11] SR-03 ② 모든 구역이 낡았으면 false이고 아무것도 바꾸지 않는다', () => {
    const e = engine();
    for (const s of SECTIONS) delta(e, s, 6, [[s + 1, HELD]]);
    e.toggleMine(8);
    const before = everything(e);
    expect(e.applyFullSnapshot(decodeSnapshot(fullSnapshot({ versions: [5, 5, 5, 5], taken: [[8], [], [14], [0, 1, 2]] })))).toBe(false);
    expect(everything(e)).toEqual(before);
  });

  it('[FE-T11] SR-03 ③ 세대가 낮으면 구역 번호가 더 높아도 false이고 아무것도 바꾸지 않는다', () => {
    const e = engine();
    const before = everything(e);
    expect(e.applyFullSnapshot(decodeSnapshot(fullSnapshot({ seatEpoch: EPOCH - 1, versions: [9, 9, 9, 9], taken: [[1], [2], [3], [4]] })))).toBe(false);
    expect(everything(e)).toEqual(before);
  });

  it('[FE-T11] SR-03 ④ 세대가 높으면 구역 번호가 더 낮아도 모두 반영하고 세대와 번호를 스냅샷 값으로 바꾼다', () => {
    const e = engine();
    delta(e, 1, 6, [[2, AVAILABLE]]);
    expect(e.applyFullSnapshot(decodeSnapshot(fullSnapshot({ seatEpoch: EPOCH + 1, versions: [1, 2, 5, 9], taken: [[1], [2], [], [14]] })))).toBe(true);
    expect(SECTIONS.map((s) => stateOf(e, s))).toEqual([seats({ 1: UNAVAILABLE }), seats({ 2: UNAVAILABLE }), seats({}), seats({ 14: UNAVAILABLE })]);
    expect([...e.versions.version]).toEqual([1, 2, 5, 9]);
    expect(e.versions.seatEpoch).toBe(EPOCH + 1);
  });

  it('[FE-T11] SR-03 ⑤ 낡은 구역이 섞여도 반영하는 구역의 다른 분 선택·판매·내 좌석 표시를 지키고, 점유가 풀린 좌석은 가능이 된다', () => {
    const e = engine();
    delta(e, 0, 6, [[2, HELD]]);
    delta(e, 1, 6, [[5, HELD], [6, SOLD], [9, HELD], [10, SOLD]]);
    // 내 좌석: 구역 0의 4번(낡은 구역), 구역 1의 7번
    e.toggleMine(4);
    e.toggleMine(SEATS + 7);
    expect(e.applyFullSnapshot(decodeSnapshot(fullSnapshot({ versions: [5, 7, 5, 5], taken: [[2, 4], [5, 6, 7, 8], [0], [0]] })))).toBe(true);
    // 스냅샷의 점유는 무엇 때문인지 모른다: 아는 값(5·6번)은 지키고, 내 좌석(7번)은 다른 분 선택으로 두어 내 표시가 남고, 처음 본 점유(8번)만 선택 불가다
    expect(stateOf(e, 1)).toEqual(seats({ 5: HELD, 6: SOLD, 7: HELD, 8: UNAVAILABLE }));
    // 낡은 구역은 내 좌석이 점유로 와도 그대로다
    expect(stateOf(e, 0)).toEqual(seats({ 0: UNAVAILABLE, 2: HELD }));
    expect([4, SEATS + 7].map((k) => e.isMine(k))).toEqual([true, true]);
    expect([...e.versions.version]).toEqual([6, 7, 5, 5]);
  });

  it('[FE-T11] SR-03 ⑥ 낡은 구역이 섞여도 반영한 구역의 저장해 둔 그림을 버려, 다음 그리기에서 새 상태로 보인다', () => {
    const made: Array<ReturnType<typeof fakeCtx>> = [];
    const e = engine({
      create: () => {
        const ctx = fakeCtx();
        made.push(ctx);
        return { ctx, finish: () => ({ image: ctx }) };
      },
    });
    /** 그림 하나에서 점유 색으로 칠한 좌석 수 */
    const taken = (c: ReturnType<typeof fakeCtx>) => c.calls.filter(([name, fill]) => name === 'fill' && fill === seatStyle('sold', 'light').fill).length;
    e.draw();
    expect(made).toHaveLength(4);
    delta(e, 0, 6, [[2, HELD]]);
    e.draw();
    made.length = 0;
    expect(e.applyFullSnapshot(decodeSnapshot(fullSnapshot({ versions: [5, 6, 5, 5], taken: [[0], [0, 1, 2, 3], [0], [0]] })))).toBe(true);
    e.draw();
    // 다시 만든 그림 가운데 구역 1의 것에는 점유 좌석이 넷이다(다른 구역은 점유가 하나씩이고, 함께 다시 만들어도 된다)
    expect(made.map(taken)).toContain(4);
  });
});
