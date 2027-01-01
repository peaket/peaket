// 시야 제한석(ADR-0720 결정 1, docs/frontend.md §5.2). 좌석을 고르기 전에 지도와 목록에서 알 수 있어야 한다.
import { describe, expect, it, vi } from 'vitest';
import { MAX_SEAT_PX } from '../src/engine';
import { decodeLayout } from '../src/layout';
import { PATTERN_MIN_PX, seatStyle } from '../src/paint';
import { FromWorker, type FromWorker as Message } from '../src/protocol';
import { createHandler } from '../src/worker';
import { encodeSnapshot, fakeCtx, makeLayout } from './fixtures';

/** 시야 제한 좌석. 구역의 둘째 줄이라 휠체어석도 판매 제외도 아니다 */
const RESTRICTED = 25;
const ORDINARY = 26;

function layoutWithMark() {
  const file = makeLayout({ jitter: false });
  file.sections[0]!.seats.flags[RESTRICTED] = 4;
  return file;
}

async function open(file = layoutWithMark()) {
  const posted: Message[] = [];
  const ctx = fakeCtx();
  const clock = { now: 1_000 };
  const host = {
    post: (m: unknown) => void posted.push(FromWorker.parse(m)),
    fetch: vi.fn(async (url: string) =>
      url.includes('snap')
        ? new Response(encodeSnapshot({ layoutVersion: file.layoutVersion, seatEpoch: 1, sections: [[0, 1], [1, 1], [2, 1], [3, 1]], occupied: Array<boolean>(800).fill(false) }).buffer as ArrayBuffer)
        : new Response(JSON.stringify(file)),
    ),
    nextFrame: async () => {},
    now: () => clock.now,
  };
  const handle = createHandler(host, () => ctx as never);
  await handle({ type: 'init', canvas: {}, layoutUrl: 'http://w/1.json', snapshotUrl: 'http://a/snap', admission: { token: 'adm' }, width: 600, height: 400, dpr: 1, theme: 'light' });
  const L = decodeLayout(file);
  const last = <T extends Message['type']>(type: T) => posted.filter((m): m is Extract<Message, { type: T }> => m.type === type).at(-1);
  /** 좌석 k를 가운데에 두고 좌석 지름이 px가 되게 맞춘다 */
  const zoomTo = (px: number, k: number) => handle({ type: 'camera', zoom: (last('view')!.maxZoom * px) / MAX_SEAT_PX, x: L.x[k]!, y: L.y[k]! });
  const press = async (k: number) => {
    const { scale, tx, ty } = last('view')!.camera;
    const at = { x: tx + L.x[k]! * scale, y: ty + L.y[k]! * scale };
    clock.now += 10_000;
    await handle({ type: 'pointer', kind: 'down', ...at });
    await handle({ type: 'pointer', kind: 'up', ...at });
    return last('hit');
  };
  return { handle, posted, ctx, last, zoomTo, press };
}

/** 시야 제한 표시(세모)의 꼭짓점을 이은 횟수 */
const triangles = (calls: readonly (readonly unknown[])[]) => calls.filter(([name], i) => name === 'moveTo' && calls[i + 1]?.[0] === 'lineTo' && calls[i + 2]?.[0] === 'lineTo' && calls[i + 3]?.[0] === 'closePath').length;

describe('FE-T51 시야 제한석', () => {
  it('FE-T51 ① 좌석맵을 열면 시야 제한 좌석 수를 알린다', async () => {
    expect((await open()).last('ready')!.restrictedViewSeats).toBe(1);
    expect((await open(makeLayout())).last('ready')!.restrictedViewSeats).toBe(0);
  });

  it('FE-T51 ② 시야 제한 좌석만 색이 아닌 세모 표시를 함께 그린다', async () => {
    const { ctx, zoomTo } = await open();
    await zoomTo(32, RESTRICTED);
    ctx.calls.length = 0;
    await zoomTo(33, RESTRICTED);
    expect(triangles(ctx.calls)).toBe(1);

    const plain = await open(makeLayout({ jitter: false }));
    plain.ctx.calls.length = 0;
    await plain.zoomTo(33, RESTRICTED);
    expect(triangles(plain.ctx.calls)).toBe(0);
  });

  it('FE-T51 ③ 표시가 보이지 않을 만큼 작을 때 누르면 고르지 않고 표시가 보이게 키운다. 다시 누르면 고른다', async () => {
    const { zoomTo, press, last } = await open();
    await zoomTo(PATTERN_MIN_PX - 1, RESTRICTED);
    expect(await press(RESTRICTED)).toMatchObject({ seatIndex: -1, seatId: null });
    expect((last('view')!.zoom * MAX_SEAT_PX) / last('view')!.maxZoom).toBeGreaterThanOrEqual(PATTERN_MIN_PX);
    expect(await press(RESTRICTED)).toMatchObject({ seatIndex: RESTRICTED, selectable: true, restrictedView: true });
  });

  it('FE-T51 ④ 보통 좌석은 작을 때도 바로 고르고, 시야 제한이라고 알리지 않는다', async () => {
    const { zoomTo, press } = await open();
    await zoomTo(PATTERN_MIN_PX - 1, ORDINARY);
    const hit = await press(ORDINARY);
    expect(hit).toMatchObject({ seatIndex: ORDINARY, selectable: true });
    expect(hit).not.toHaveProperty('restrictedView');
  });

  it('FE-T51 ⑤ 좌석 목록이 연 구역에 시야 제한 좌석의 자리를 싣는다', async () => {
    const { handle, last } = await open();
    await handle({ type: 'listSection', section: 0 });
    expect(last('sectionState')!.seats.restrictedView).toEqual([RESTRICTED]);
  });

  it('FE-T51 ⑥ 내가 고른 뒤에도 표시가 남는다', async () => {
    const { handle, ctx, zoomTo } = await open();
    await zoomTo(32, RESTRICTED);
    await handle({ type: 'select', seatIndex: RESTRICTED });
    ctx.calls.length = 0;
    await zoomTo(33, RESTRICTED);
    expect(triangles(ctx.calls)).toBe(1);
    expect(ctx.calls.some(([, color]) => color === seatStyle('mine', 'light').fill)).toBe(true);
  });
});
