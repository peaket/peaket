// 접근성 좌석 목록에 실시간 변경분이 보이는 상태(docs/frontend.md §4.7·§5.2 '접근성 목록', ADR-0227 결정 1, 계획 docs/review/plans/FIX-list-delta-state-2026-12-22.md LD-01~07, FE-T11).
// 서버 변경분의 번호(0 가능, 1 다른 분 선택, 2 판매)와 목록의 번호(LIST_STATES)는 다르다. 단언은 화면이 쌓아 가진 상태(list)로 한다.
// 처리기·엔진·해독기는 진짜이고, 소켓·시계·응답만 가짜다.
import { describe, expect, it } from 'vitest';
import { seatStyle } from '../src/paint';
import { LIST_STATES } from '../src/protocol';
import { encodeDelta, encodeSnapshot, makeLayout } from './fixtures';
import { setup } from './stream-harness';

type ListState = (typeof LIST_STATES)[number];
const code = (s: ListState) => LIST_STATES.indexOf(s);
/** 서버 변경분에 싣는 좌석 상태(docs/frontend.md §4.4.1 'state 값') */
const [FREE, HELD, SOLD] = [0, 1, 2];

/** 시험이 보는 좌석(구역 안 거리): 가운데 열의 이웃한 넷 */
const [A, B, C, D] = [110, 111, 112, 113];
/** fixtures의 좌석맵 파일: 구역마다 첫 두 자리는 휠체어석, 마지막 자리는 판매에서 뺀 좌석이다 */
const WHEELCHAIR = 0;
const EXCLUDED = 199;
const SEATS = 200;

type Changes = Array<[offset: number, state: number]>;
/** 가능이 아닌 좌석만 적은 목록 상태. 적지 않은 좌석은 모두 가능이다 */
type Marks = Record<number, ListState>;

const marked = (marks: Marks) => Object.fromEntries(Object.entries({ [EXCLUDED]: 'unavailable' as const, ...marks }).map(([offset, s]) => [offset, code(s)]));

/** 구역 0으로 확대하고 실시간 연결을 연 화면. 구역 스냅샷은 시험이 answer로 답한다. 모든 구역의 번호는 1에서 시작한다 */
async function open(o: { listed: number | null; occupied?: number[] }) {
  const layout = makeLayout({ sections: 4, rows: 10, perRow: 20, jitter: false });
  const s = setup({
    layout,
    deferSection: true,
    snapshot: () => encodeSnapshot({ layoutVersion: layout.layoutVersion, seatEpoch: 1, sections: layout.sections.map((_, i) => [i, 1] as [number, number]), occupied: Array.from({ length: layout.seatCount }, (_, k) => (o.occupied ?? []).includes(k)) }),
  });

  /** 화면이 가진 목록(SeatsLive.tsx의 onMessage와 같은 규칙): 연 구역의 sectionState를 받고, 그 뒤 stateChanged를 덮어쓴다 */
  let listed: number | null = null;
  let screen: { section: number; states: Uint8Array } | null = null;
  /** 목록에 알린 메시지. emptied는 보낸 쪽의 두 배열이 비었는가(소유권을 넘겼는가)다 */
  const told: Array<{ type: 'sectionState' | 'stateChanged'; section: number; version: number; offsets: number[]; emptied: boolean }> = [];
  const post = s.host.post.bind(s.host);
  s.host.post = (m, transfer) => {
    // 진짜 postMessage처럼 넘긴 배열은 보낸 쪽에서 비우고, 넘기지 않은 배열은 복사한다
    const got = structuredClone(m, { transfer });
    post(got);
    if (got.type === 'sectionState' && m.type === 'sectionState') {
      told.push({ type: got.type, section: got.section, version: got.version, offsets: [], emptied: m.states.buffer.byteLength === 0 });
      if (got.section === listed) screen = { section: got.section, states: got.states };
    } else if (got.type === 'stateChanged' && m.type === 'stateChanged') {
      told.push({ type: got.type, section: got.section, version: got.version, offsets: [...got.offsets].sort((a, b) => a - b), emptied: m.offsets.buffer.byteLength === 0 && m.states.buffer.byteLength === 0 });
      if (screen?.section !== got.section) return;
      const states = screen.states.slice();
      got.offsets.forEach((offset, i) => {
        states[offset] = got.states[i]!;
      });
      screen = { section: got.section, states };
    }
  };

  const socket = await s.ready();
  await s.handle({ type: 'focusSection', section: 0 });
  const listSection = async (section: number | null) => {
    listed = section;
    if (section === null) screen = null;
    await s.handle({ type: 'listSection', section });
  };
  await listSection(o.listed);

  /** 목록에 보이는 상태: 가능이 아닌 좌석의 {구역 안 거리: 상태 번호} */
  const list = (): Record<string, number> => {
    if (!screen) throw new Error('목록이 닫혀 있다');
    expect(screen.states).toHaveLength(SEATS);
    return Object.fromEntries([...screen.states].map((c, offset) => [offset, c] as const).filter(([, c]) => c !== code('available')));
  };
  return {
    ...s,
    told,
    listSection,
    list,
    /** 한 묶음에 담긴 구역들의 변경분 */
    async batch(sections: Array<{ index: number; version: number; changes: Changes }>, seatEpoch = 1) {
      socket.frame(encodeDelta({ seatEpoch, sections }));
      await s.t.flush();
    },
    /** 구역 0의 변경분 하나 */
    async delta(version: number, changes: Changes) {
      await this.batch([{ index: 0, version, changes }]);
    },
    /** 기다리던 구역 0 스냅샷 요청에 답한다. 가장 오래된 요청부터 하나씩이다 */
    async answer(version: number, occupied: number[] = []) {
      const call = s.sectionCalls.shift();
      if (call?.section !== 0) throw new Error('구역 0의 스냅샷 요청이 없다');
      const snap = encodeSnapshot({ flags: 1, layoutVersion: layout.layoutVersion, seatEpoch: 1, sections: [[0, version]], occupied: Array.from({ length: SEATS }, (_, k) => occupied.includes(k)) });
      call.respond(new Response(new Uint8Array(snap)));
      await s.t.flush();
    },
    select: (offset: number) => s.handle({ type: 'select', seatIndex: offset }),
    setMine: (offset: number, on: boolean) => s.handle({ type: 'setMine', seatIds: [layout.sections[0]!.seats.seatId[offset]!], on }),
    /** 지도에서 구역 0의 그 좌석에 마지막으로 칠한 안쪽 색 */
    drawnFill(offset: number): unknown {
      const cam = s.posted.filter((m) => m.type === 'view').at(-1)!.camera as { scale: number; tx: number; ty: number };
      const { x, y } = layout.sections[0]!.seats;
      const at = { x: x[offset]! * cam.scale + cam.tx, y: y[offset]! * cam.scale + cam.ty };
      const { calls } = s.ctx;
      const i = calls.findLastIndex(([name, cx, cy], k) => name === 'arc' && Math.abs(Number(cx) - at.x) < 0.01 && Math.abs(Number(cy) - at.y) < 0.01 && calls[k + 2]?.[0] === 'fill');
      if (i < 0) throw new Error('그 좌석을 그린 적이 없다');
      return calls[i + 2]![1];
    },
    /** 끝 확인(LD-06): 목록이 정본 값대로 보이고, 닫지 않고 같은 구역을 다시 열어 받은 전체 상태와 같다 */
    async expectSettled(marks: Marks) {
      const shown = list();
      expect(shown).toEqual(marked(marks));
      const before = told.length;
      await listSection(0);
      expect(told.slice(before)).toEqual([expect.objectContaining({ type: 'sectionState', section: 0 })]);
      expect(list(), '다시 연 구역의 상태').toEqual(shown);
      expect(s.posted.filter((m) => m.type === 'error')).toEqual([]);
    },
  };
}

describe('FE-T11 좌석 목록에 보이는 실시간 변경분', () => {
  it('[FE-T11] LD-01 ① 판매 변경분은 판매로, 홀드 변경분은 다른 분 선택으로 보인다', async () => {
    const s = await open({ listed: 0 });
    await s.delta(2, [[A, SOLD], [B, HELD], [C, HELD]]);
    expect(s.list()).toEqual(marked({ [A]: 'sold', [B]: 'held-by-others', [C]: 'held-by-others' }));
    // 홀드가 판매로 확정된다
    await s.delta(3, [[B, SOLD]]);
    await s.expectSettled({ [A]: 'sold', [B]: 'sold', [C]: 'held-by-others' });
  });

  it('[FE-T11] LD-01 ② 홀드·판매였던 좌석과 첫 스냅샷에서 점유였던 좌석이 풀리면 가능으로 보인다', async () => {
    const s = await open({ listed: 0, occupied: [D] });
    expect(s.list()).toEqual(marked({ [D]: 'sold' }));
    await s.delta(2, [[A, HELD], [B, SOLD]]);
    await s.delta(3, [[A, FREE], [B, FREE], [D, FREE]]);
    await s.expectSettled({});
  });

  it('[FE-T11] LD-02 ① 내가 고른 좌석은 홀드 변경분이 와도 내 선택이고 판매 변경분이 오면 판매다. 지도와 같다', async () => {
    const s = await open({ listed: 0 });
    await s.select(A);
    await s.delta(2, [[A, HELD], [B, HELD]]);
    expect(s.list()).toEqual(marked({ [A]: 'mine', [B]: 'held-by-others' }));
    expect(s.drawnFill(A)).toBe(seatStyle('mine', 'light').fill);
    await s.delta(3, [[A, SOLD]]);
    expect(s.drawnFill(A)).toBe(seatStyle('sold', 'light').fill);
    await s.expectSettled({ [A]: 'sold', [B]: 'held-by-others' });
  });

  it('[FE-T11] LD-02 ② 내 표시를 켰다 끈 좌석도 그 뒤 변경분대로 보인다', async () => {
    // 새로고침으로 되살린 내 홀드처럼 첫 스냅샷에 점유로 온 좌석이다. 처음 알린 상태(판매)로 되돌아가는 변경분을 빠뜨리기 쉽다
    const s = await open({ listed: 0, occupied: [D] });
    await s.setMine(D, true);
    expect(s.list()).toEqual(marked({ [D]: 'mine' }));
    await s.setMine(D, false);
    expect(s.list()).toEqual(marked({ [D]: 'held-by-others' }));
    await s.delta(2, [[D, SOLD]]);
    await s.expectSettled({ [D]: 'sold' });
  });

  it('[FE-T11] LD-03 ① 좌석맵 파일이 판매에서 뺀 좌석은 어떤 변경분이 와도 선택 불가다', async () => {
    const s = await open({ listed: 0 });
    for (const [i, state] of [HELD, SOLD, FREE].entries()) {
      await s.delta(2 + i, [[EXCLUDED, state]]);
      expect(s.list(), `변경분 ${state}`).toEqual(marked({ [EXCLUDED]: 'unavailable' }));
    }
    await s.expectSettled({ [EXCLUDED]: 'unavailable' });
  });

  it('[FE-T11] LD-03 ② 휠체어석도 홀드·판매로 보이고, 풀리면 가능으로 보인다', async () => {
    const s = await open({ listed: 0 });
    await s.delta(2, [[WHEELCHAIR, HELD], [WHEELCHAIR + 1, SOLD]]);
    expect(s.list()).toEqual(marked({ [WHEELCHAIR]: 'held-by-others', [WHEELCHAIR + 1]: 'sold' }));
    await s.delta(3, [[WHEELCHAIR, FREE], [WHEELCHAIR + 1, FREE]]);
    await s.expectSettled({});
  });

  it('[FE-T11] LD-04 ① 낡은 변경분만 오면 목록에 아무것도 보내지 않는다', async () => {
    const s = await open({ listed: 0 });
    await s.delta(2, [[A, HELD]]);
    const before = s.told.length;
    await s.delta(2, [[A, SOLD], [B, HELD]]);
    await s.delta(1, [[A, FREE], [B, HELD]]);
    // 세대가 낮은 묶음은 번호가 다음이어도 버린다(docs/frontend.md §4.4.1 '판 처리')
    await s.batch([{ index: 0, version: 3, changes: [[B, HELD]] }], 0);
    // 같은 묶음에서 다른 구역만 반영된다
    await s.batch([{ index: 0, version: 2, changes: [[B, HELD]] }, { index: 1, version: 2, changes: [[B, HELD]] }]);
    expect(s.told).toHaveLength(before);
    // 세대가 낮아 버린 값(B)도 뒤에 반영되는 변경분에 섞이지 않는다
    await s.delta(3, [[C, HELD]]);
    await s.expectSettled({ [A]: 'held-by-others', [C]: 'held-by-others' });
  });

  it('[FE-T11] LD-04 ② 버린 변경분의 값은 뒤에 다른 변경분이 반영될 때도 섞이지 않는다', async () => {
    const s = await open({ listed: 0 });
    await s.delta(2, [[A, HELD]]);
    await s.delta(1, [[A, FREE], [C, HELD]]);
    await s.delta(3, [[B, HELD]]);
    await s.expectSettled({ [A]: 'held-by-others', [B]: 'held-by-others' });
  });

  it('[FE-T11] LD-05 ① 목록을 열어 둔 채 번호가 건너뛰면, 기다린 변경분을 스냅샷 뒤에 다시 얹은 결과로 보인다', async () => {
    const s = await open({ listed: 0 });
    await s.delta(3, [[A, SOLD], [B, HELD]]);
    await s.delta(4, [[B, FREE], [C, HELD]]);
    // 스냅샷을 기다리는 동안에는 지도에도 반영하지 않는다
    expect(s.list()).toEqual(marked({}));
    await s.answer(2, [D]);
    expect(s.list()).toEqual(marked({ [A]: 'sold', [C]: 'held-by-others', [D]: 'sold' }));
    // 스냅샷으로 바뀐 좌석(D)이 목록을 열 때의 상태로 되돌아가는 변경분도 보인다
    await s.delta(5, [[A, FREE], [D, FREE]]);
    await s.expectSettled({ [C]: 'held-by-others' });
  });

  it('[FE-T11] LD-05 ② 스냅샷을 기다리는 사이에 목록을 열어도, 그 전에 온 변경분이 스냅샷 뒤 목록에 보인다', async () => {
    const s = await open({ listed: null });
    await s.delta(3, [[A, SOLD], [B, HELD]]);
    await s.listSection(0);
    expect(s.list()).toEqual(marked({}));
    await s.answer(2);
    await s.expectSettled({ [A]: 'sold', [B]: 'held-by-others' });
  });

  it.each([
    { name: '번호가 같으면', snapshot: 3, waiting: [], result: {} },
    { name: '번호가 더 크면', snapshot: 5, waiting: [], result: {} },
    { name: '기다린 둘 가운데 뒤의 것만 새것이면', snapshot: 3, waiting: [[C, HELD]] as Changes, result: { [C]: 'held-by-others' } as Marks },
  ])('[FE-T11] LD-05 ③ 스냅샷이 기다린 변경분보다 낡지 않으면 스냅샷 값이 남는다: $name', async ({ snapshot, waiting, result }) => {
    const s = await open({ listed: 0 });
    await s.delta(3, [[A, HELD], [B, FREE]]);
    if (waiting.length > 0) await s.delta(4, waiting);
    await s.answer(snapshot, [B]);
    await s.expectSettled({ [B]: 'sold', ...result });
  });

  /** 섞인 흐름. 걸음마다 그때 목록에 보여야 하는 상태를 적었다 */
  const steps: Array<{ name: string; run: (s: Awaited<ReturnType<typeof open>>) => Promise<void>; then: Marks }> = [
    { name: '좌석 고르기', run: (s) => s.select(A), then: { [A]: 'mine', [D]: 'sold' } },
    { name: '내 홀드와 남의 구매', run: (s) => s.delta(2, [[A, HELD], [B, SOLD]]), then: { [A]: 'mine', [B]: 'sold', [D]: 'sold' } },
    { name: '낡은 변경분', run: (s) => s.delta(1, [[B, FREE], [C, HELD]]), then: { [A]: 'mine', [B]: 'sold', [D]: 'sold' } },
    { name: '휠체어석과 판매에서 뺀 좌석', run: (s) => s.delta(3, [[WHEELCHAIR, HELD], [EXCLUDED, SOLD]]), then: { [A]: 'mine', [B]: 'sold', [D]: 'sold', [WHEELCHAIR]: 'held-by-others' } },
    { name: '번호 건너뜀', run: (s) => s.delta(5, [[B, FREE], [C, SOLD]]), then: { [A]: 'mine', [B]: 'sold', [D]: 'sold', [WHEELCHAIR]: 'held-by-others' } },
    { name: '구역 스냅샷', run: (s) => s.answer(4, [A, B, WHEELCHAIR]), then: { [A]: 'mine', [C]: 'sold', [WHEELCHAIR]: 'held-by-others' } },
    { name: '내 좌석 빼기', run: (s) => s.select(A), then: { [A]: 'held-by-others', [C]: 'sold', [WHEELCHAIR]: 'held-by-others' } },
    { name: '해제', run: (s) => s.delta(6, [[A, FREE], [WHEELCHAIR, FREE]]), then: { [C]: 'sold' } },
  ];
  // 다시 열면 목록이 새로 시작하므로, 걸음마다 처음부터 새로 돌려 끝에서만 다시 연다
  it.each(steps.map((step, i) => ({ ...step, n: i + 1 })))('[FE-T11] LD-06 ① 섞인 흐름의 어느 걸음에서 구역을 다시 열어도 받은 상태가 보이던 상태와 같다($n: $name)', async ({ n, then }) => {
    const s = await open({ listed: 0, occupied: [D] });
    for (const step of steps.slice(0, n)) await step.run(s);
    await s.expectSettled(then);
  });

  it('[FE-T11] LD-06 ② 30초 전체 스냅샷으로 바뀐 좌석도 그 뒤 변경분대로 보인다', async () => {
    const occupied: number[] = [];
    const s = await open({ listed: 0, occupied });
    // 1초 머물러 구역을 구독하고, 구독할 때의 구역 스냅샷을 받는다
    await s.t.advance(1_000);
    await s.answer(1);
    // 변경분을 잃은 판매가 첫 스냅샷 30초 뒤의 전체 스냅샷에 실려 온다(ADR-0514)
    occupied.push(A);
    await s.t.advance(29_000);
    expect(s.list()).toEqual(marked({ [A]: 'sold' }));
    // 목록을 열 때의 상태(가능)로 되돌아가는 변경분을 빠뜨리기 쉽다
    await s.delta(2, [[A, FREE], [B, HELD]]);
    await s.expectSettled({ [B]: 'held-by-others' });
  });

  it('[FE-T11] LD-07 ① 다른 구역의 변경분은 알리지 않고, 구역을 바꿔 열면 새 구역의 변경분만 보인다', async () => {
    const s = await open({ listed: 0 });
    const before = s.told.length;
    await s.batch([{ index: 1, version: 2, changes: [[B, HELD]] }]);
    expect(s.told).toHaveLength(before);
    await s.batch([{ index: 0, version: 2, changes: [[A, HELD]] }, { index: 1, version: 3, changes: [[C, HELD]] }]);
    expect(s.told.slice(before).map((m) => m.section)).toEqual([0]);
    expect(s.list()).toEqual(marked({ [A]: 'held-by-others' }));

    await s.listSection(1);
    expect(s.list()).toEqual(marked({ [B]: 'held-by-others', [C]: 'held-by-others' }));
    const switched = s.told.length;
    // 앞 구역에서 이미 알린 좌석과 같은 자리(A)가 새 구역에서도 같은 상태로 바뀐다. D는 두 구역의 상태가 갈려, 앞 구역의 값을 읽으면 드러난다
    await s.batch([{ index: 0, version: 3, changes: [[D, HELD]] }, { index: 1, version: 4, changes: [[A, HELD], [D, SOLD]] }]);
    expect(s.told.slice(switched).map((m) => [m.section, m.version])).toEqual([[1, 4]]);
    expect(s.list()).toEqual(marked({ [A]: 'held-by-others', [B]: 'held-by-others', [C]: 'held-by-others', [D]: 'sold' }));
  });

  it('[FE-T11] LD-07 ② 닫힌 목록에는 알리지 않고, 다시 열면 닫은 사이의 변화까지 보인다', async () => {
    const s = await open({ listed: null });
    await s.delta(2, [[A, HELD]]);
    expect(s.told).toEqual([]);
    await s.listSection(0);
    await s.listSection(null);
    const closed = s.told.length;
    await s.delta(3, [[A, FREE], [B, HELD]]);
    expect(s.told).toHaveLength(closed);
    await s.listSection(0);
    expect(s.list()).toEqual(marked({ [B]: 'held-by-others' }));
    await s.delta(4, [[A, HELD], [B, FREE]]);
    await s.expectSettled({ [A]: 'held-by-others' });
  });

  it('[FE-T11] LD-07 ③ 바뀐 좌석만 반영한 구역 번호와 함께 알리고, 두 배열은 소유권을 넘긴다', async () => {
    const s = await open({ listed: 0 });
    const before = s.told.length;
    await s.delta(2, [[B, HELD], [A, HELD]]);
    await s.delta(3, [[C, HELD]]);
    expect(s.told.slice(before)).toEqual([
      { type: 'stateChanged', section: 0, version: 2, offsets: [A, B], emptied: true },
      { type: 'stateChanged', section: 0, version: 3, offsets: [C], emptied: true },
    ]);
    // 다시 얹은 뒤의 번호는 스냅샷(4)이 아니라 마지막으로 얹은 변경분(6)의 번호다
    await s.delta(5, [[A, FREE]]);
    await s.delta(6, [[D, HELD]]);
    await s.answer(4, [A, B, C]);
    expect(s.told.at(-1)).toMatchObject({ type: 'stateChanged', section: 0, version: 6, emptied: true });
    await s.expectSettled({ [B]: 'held-by-others', [C]: 'held-by-others', [D]: 'held-by-others' });
  });
});
