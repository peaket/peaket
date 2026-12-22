// 실행부가 내 좌석 표시를 켜고 끄는 setMine 메시지(docs/frontend.md §4.7·§5.2, 계획 docs/review/plans/FIX-amend-retry-loop-2026-12-22.md AL-08 ②).
// 좌석 바꾸기가 실패해 되돌릴 때 쓴다. 내 홀드도 서버 변경분에는 '다른 분 선택'으로 오므로 뒤집기(select)로는 다시 켜지지 않는다.
import { describe, expect, it } from 'vitest';
import { seatStyle } from '../src/paint';
import { LIST_STATES } from '../src/protocol';
import { encodeDelta, encodeSnapshot, makeLayout } from './fixtures';
import { setup, type Posted } from './stream-harness';

/** 시험이 보는 좌석(구역 안 거리): 6번째 열의 가운데. 미니맵에 가리지 않는다 */
const SEAT = 110;
/** 첫 스냅샷에서 이미 점유인 좌석(새로고침으로 되살린 내 홀드의 좌석이 이렇게 온다) */
const OCCUPIED = 113;
const code = (s: (typeof LIST_STATES)[number]) => LIST_STATES.indexOf(s);

/** 구역 0으로 확대하고 실시간 연결을 연 화면. listed는 접근성 목록이 연 구역이다 */
async function open(listed: number | null) {
  const layout = makeLayout({ sections: 4, rows: 10, perRow: 20, jitter: false });
  const s = setup({
    layout,
    snapshot: () => encodeSnapshot({ layoutVersion: layout.layoutVersion, seatEpoch: 1, sections: layout.sections.map((_, i) => [i, 1] as [number, number]), occupied: Array.from({ length: layout.seatCount }, (_, i) => i === OCCUPIED) }),
  });
  const socket = await s.ready();
  await s.handle({ type: 'focusSection', section: 0 });
  await s.handle({ type: 'listSection', section: listed });
  /** 보낸 메시지와 소유권을 넘긴 배열 */
  const transfers: Array<[Posted, Transferable[]]> = [];
  const post = s.host.post.bind(s.host);
  s.host.post = (m, t) => {
    transfers.push([m, t ?? []]);
    post(m, t);
  };
  let seen = s.posted.length;
  const indexOf = (section: number, offset: number) => layout.sections[section]!.seatIndexRange.from + offset;
  const pointOf = (offset: number) => {
    const cam = s.posted.filter((m) => m.type === 'view').at(-1)!.camera as { scale: number; tx: number; ty: number };
    const { x, y } = layout.sections[0]!.seats;
    return { x: x[offset]! * cam.scale + cam.tx, y: y[offset]! * cam.scale + cam.ty };
  };
  return {
    ...s,
    transfers,
    seatId: (section: number, offset: number) => layout.sections[section]!.seats.seatId[offset]!,
    select: (section: number, offset: number) => s.handle({ type: 'select', seatIndex: indexOf(section, offset) }),
    setMine: (seatIds: string[], on: boolean) => s.handle({ type: 'setMine', seatIds, on }),
    /** 구역 0의 변경분: 그 좌석이 '다른 분 선택'이 된다(내가 잡은 좌석도 이렇게 온다) */
    async heldDelta(offset: number, version = 2) {
      socket.frame(encodeDelta({ seatEpoch: 1, sections: [{ index: 0, version, changes: [[offset, 1]] }] }));
      await s.t.flush();
    },
    /** 앞서 본 뒤로 목록에 알린 바뀐 좌석들 [구역, 거리, 상태 코드]. 메시지를 몇 개로 나눴는지는 보지 않는다 */
    listChanges(): Array<[number, number, number]> {
      const fresh = s.posted.slice(seen).filter((m) => m.type === 'stateChanged');
      seen = s.posted.length;
      return fresh.flatMap((m) => [...(m.offsets as Uint32Array)].map((offset, i) => [m.section as number, offset, (m.states as Uint8Array)[i]!] as [number, number, number])).sort((a, b) => a[1] - b[1]);
    },
    /** 구역 0의 그 좌석 자리에 마지막으로 칠한 안쪽 색 */
    drawnFill(offset: number): unknown {
      const p = pointOf(offset);
      const { calls } = s.ctx;
      for (let i = calls.length - 1; i >= 0; i--) {
        const [name, x, y] = calls[i]!;
        const fill = calls[i + 2];
        if (name === 'arc' && Math.abs(Number(x) - p.x) < 0.01 && Math.abs(Number(y) - p.y) < 0.01 && fill?.[0] === 'fill') return fill[1];
      }
      throw new Error('그 좌석을 그린 적이 없다');
    },
    /** 구역 0의 그 좌석을 눌렀을 때 고르거나 뺄 수 있다고 답하는가 */
    async selectable(offset: number): Promise<unknown> {
      await s.handle({ type: 'pointer', kind: 'up', ...pointOf(offset) });
      const hit = s.posted.filter((m) => m.type === 'hit').at(-1)!;
      expect(hit.seatId).toBe(layout.sections[0]!.seats.seatId[offset]);
      return hit.selectable;
    },
    selection: () => s.posted.filter((m) => m.type === 'selection').at(-1)!.seatIndexes,
  };
}

/** 좌석을 고르고, 내 홀드의 변경분이 온 뒤, 뺀다. 되돌리기 바로 앞의 화면이다 */
async function removedAfterHeld(listed: number | null) {
  const s = await open(listed);
  await s.select(0, SEAT);
  await s.heldDelta(SEAT);
  await s.select(0, SEAT);
  expect(s.selection()).toEqual([]);
  s.listChanges();
  return s;
}

describe('SCR-010 AL-08 setMine으로 내 좌석 표시를 되돌린다', () => {
  it('SCR-010 AL-08 ②-1 내 홀드의 변경분이 온 뒤 뺀 좌석을 setMine으로 켜면 내 좌석으로 보이고, 다시 눌러 뺄 수 있다', async () => {
    const s = await removedAfterHeld(null);
    expect(s.drawnFill(SEAT)).toBe(seatStyle('held-by-others', 'light').fill);
    expect(await s.selectable(SEAT)).toBe(false);

    await s.setMine([s.seatId(0, SEAT)], true);
    expect(s.drawnFill(SEAT)).toBe(seatStyle('mine', 'light').fill);
    expect(await s.selectable(SEAT)).toBe(true);
    // 켜진 좌석을 다시 켜도 꺼지지 않는다
    await s.setMine([s.seatId(0, SEAT)], true);
    expect(await s.selectable(SEAT)).toBe(true);

    await s.select(0, SEAT);
    expect(s.selection()).toEqual([]);
    expect(s.drawnFill(SEAT)).toBe(seatStyle('held-by-others', 'light').fill);
  });

  it('SCR-010 AL-08 ②-2 목록이 연 구역의 좌석을 켜고 끄면 그때마다 바뀐 좌석의 새 상태를 구역 번호와 함께 알리고, 배열은 소유권을 넘긴다', async () => {
    const s = await removedAfterHeld(0);
    await s.setMine([s.seatId(0, SEAT)], true);
    expect(s.listChanges()).toEqual([[0, SEAT, code('mine')]]);
    await s.setMine([s.seatId(0, SEAT)], false);
    expect(s.listChanges()).toEqual([[0, SEAT, code('held-by-others')]]);

    const sent = s.transfers.filter(([m]) => m.type === 'stateChanged').slice(-2);
    for (const [m, transfer] of sent) {
      expect(m.version).toBe(2);
      expect(transfer).toEqual([(m.offsets as Uint32Array).buffer, (m.states as Uint8Array).buffer]);
    }
  });

  it('SCR-010 AL-08 ②-3 여러 좌석을 한 번에 켜고 끄면, 목록이 연 구역에서 정말 바뀐 좌석만 알린다', async () => {
    const s = await open(0);
    await s.select(0, SEAT + 1);
    s.listChanges();
    // 이미 켜진 좌석(SEAT + 1)과 다른 구역의 좌석은 빠진다. 첫 스냅샷에서 점유로 온 좌석도 내 좌석이 된다
    await s.setMine([s.seatId(0, SEAT), s.seatId(0, SEAT + 1), s.seatId(1, SEAT), s.seatId(0, OCCUPIED)], true);
    expect(s.listChanges()).toEqual([[0, SEAT, code('mine')], [0, OCCUPIED, code('mine')]]);
    // 켜진 적 없는 좌석(SEAT + 2)은 빠진다
    await s.setMine([s.seatId(0, SEAT), s.seatId(0, SEAT + 1), s.seatId(0, SEAT + 2), s.seatId(1, SEAT)], false);
    expect(s.listChanges()).toEqual([[0, SEAT, code('available')], [0, SEAT + 1, code('available')]]);
  });

  it('SCR-010 AL-08 ②-4 바뀐 좌석이 없거나 다른 구역이거나 목록을 닫았으면 아무것도 알리지 않는다', async () => {
    const s = await open(0);
    await s.select(0, SEAT);
    s.listChanges();
    const messages = () => s.posted.filter((m) => m.type === 'stateChanged').length;
    const before = messages();
    for (const [name, seatIds, on] of [
      ['이미 켜진 좌석', [s.seatId(0, SEAT)], true],
      ['이미 꺼진 좌석', [s.seatId(0, SEAT + 1)], false],
      ['다른 구역 켜기', [s.seatId(1, SEAT)], true],
      ['다른 구역 끄기', [s.seatId(1, SEAT)], false],
      ['모르는 좌석', ['없는-좌석'], true],
      ['빈 목록', [], true],
    ] as const) {
      await s.setMine([...seatIds], on);
      expect(messages(), name).toBe(before);
    }
    await s.handle({ type: 'listSection', section: null });
    await s.setMine([s.seatId(0, SEAT + 1)], true);
    await s.setMine([s.seatId(0, SEAT + 1)], false);
    expect(messages(), '목록을 닫음').toBe(before);
    expect(s.posted.filter((m) => m.type === 'error')).toEqual([]);
  });
});
