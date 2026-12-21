// 좌석 표현(진한 테두리 + 연한 배경), 작아진 좌석·경기장 외곽 틀, 전체 보기 hover·선택 시험.
import { describe, expect, it, vi } from 'vitest';
import { color, seatColor } from '@peaket/ds/tokens';
import { contrastRatio, drawSeat, FromWorker, MAX_SEAT_PX, SEAT_DIAMETER_CM, SeatMapEngine, seatStyle } from '../src/index';
import { overviewPalette } from '../src/overview';
import { createHandler } from '../src/worker';
import { encodeSnapshot, fakeCtx, makeLayout } from './fixtures';

const snapAll = () => encodeSnapshot({ layoutVersion: 3, seatEpoch: 1, sections: [[0, 1], [1, 1], [2, 1], [3, 1]], occupied: Array(800).fill(false) });

describe('좌석 표현: 진한 테두리 + 연한 배경', () => {
  for (const mode of ['light', 'dark'] as const) {
    for (const state of ['available', 'held-by-others', 'mine', 'sold', 'unavailable', 'wheelchair'] as const) {
      it(`${mode} ${state}: 테두리는 배경보다 진하고 안쪽 배경은 연하며 무늬는 안쪽 배경과 구분된다`, () => {
        const st = seatStyle(state, mode);
        const surface = color[mode].surface;
        expect(contrastRatio(st.color, surface)).toBeGreaterThanOrEqual(3);
        expect(contrastRatio(st.fill, surface)).toBeLessThan(contrastRatio(st.color, surface));
        expect(contrastRatio(st.ink, st.fill)).toBeGreaterThanOrEqual(3);
        expect(st.color.toLowerCase()).not.toBe(st.fill.toLowerCase());
        expect(st.color.toLowerCase()).not.toBe(seatColor[mode].glyph.toLowerCase());
      });
    }
  }

  it('좌석은 상태 색으로 꽉 채우지 않고 연한 배경을 칠한 뒤 진한 테두리를 두르고 무늬를 얹는다', () => {
    const st = seatStyle('mine', 'light');
    const ctx = fakeCtx();
    drawSeat(ctx, st, 50, 50, 24);
    expect(ctx.calls).toContainEqual(['fill', st.fill]);
    expect(ctx.calls).toContainEqual(['stroke', st.color]);
    expect(ctx.calls.some(([n, c]) => n === 'fill' && c === st.color)).toBe(false);
    const inked = ctx.calls.filter(([n]) => n === 'stroke' || n === 'fill').slice(2);
    expect(inked.length).toBeGreaterThan(0);
    expect(inked.every(([, c]) => c === st.ink)).toBe(true);
    expect(st.fill).not.toBe(st.color);
  });
});

describe('작아진 좌석과 경기장 외곽 틀', () => {
  it('좌석 지름은 44cm이고 최대 확대 좌석은 60px 이하다', () => {
    expect(SEAT_DIAMETER_CM).toBe(44);
    expect(MAX_SEAT_PX).toBeLessThanOrEqual(64);
    const e = new SeatMapEngine({ ctx: fakeCtx() as never, width: 400, height: 300, dpr: 1, theme: 'light' });
    const layout = makeLayout();
    e.load(layout, snapAll());
    expect(e.seatPx()).toBeCloseTo(SEAT_DIAMETER_CM * e.cam.scale);
    e.zoomBy(1e6);
    expect(e.seatPx()).toBeCloseTo(MAX_SEAT_PX);
  });

  it('전체 배치에 연한 회색 경기장 외곽 틀을 칠하고 2px 진한 회색 테두리를 먼저 긋는다', () => {
    const ctx = fakeCtx();
    const e = new SeatMapEngine({ ctx, width: 800, height: 600, dpr: 1, theme: 'light' });
    e.load(makeLayout(), snapAll());
    const P = overviewPalette('light');
    expect(P.frameFill).toBe(color.light['surface-basement']);
    expect(P.frameLine).toBe(color.light['border-input']);
    ctx.calls.length = 0;
    e.draw();
    const frameFill = ctx.calls.findIndex(([n, c]) => n === 'fill' && c === P.frameFill);
    const frameStroke = ctx.calls.findIndex(([n, c]) => n === 'stroke' && c === P.frameLine);
    expect(frameFill).toBeGreaterThanOrEqual(0);
    expect(frameStroke).toBeGreaterThan(frameFill);
    const seatFill = ctx.calls.findIndex(([n, c]) => n === 'fill' && c === seatStyle('available', 'light').fill);
    expect(seatFill).toBeGreaterThan(frameStroke);
  });
});

describe('전체 보기에서도 hover와 선택', () => {
  it('확대하지 않은 overview에서 좌석에 올리면 hover가 되고 누르면 바로 고른다', async () => {
    const layout = makeLayout();
    const posted: Array<{ type: string } & Record<string, unknown>> = [];
    const host = {
      post: (m: unknown) => void posted.push(FromWorker.parse(m) as never),
      fetch: vi.fn(async (url: string) =>
        url.endsWith('.json') ? new Response(JSON.stringify(layout)) : new Response(snapAll().buffer as ArrayBuffer),
      ),
      nextFrame: async () => {},
      now: () => 1000,
    };
    const handle = createHandler(host, () => fakeCtx());
    await handle({ type: 'init', canvas: {}, layoutUrl: '/l.json', snapshotUrl: '/s', admission: { token: 't' }, width: 800, height: 600, dpr: 1, theme: 'light' });
    const views = () => posted.filter((m) => m.type === 'view');
    expect(views().at(-1)).toMatchObject({ level: 'overview', selectable: true });
    const cam = (views().at(-1) as unknown as { camera: { scale: number; tx: number; ty: number } }).camera;
    const sec = layout.sections[0]!.seats;
    const k = 2;
    const x = sec.x[k]! * cam.scale + cam.tx;
    const y = sec.y[k]! * cam.scale + cam.ty;
    await handle({ type: 'pointer', kind: 'move', x, y });
    expect(posted.filter((m) => m.type === 'hover').at(-1)).toMatchObject({ selectable: true });
    await handle({ type: 'pointer', kind: 'up', x, y });
    expect(posted.filter((m) => m.type === 'hit').at(-1)).toMatchObject({ seatIndex: k, seatId: 'S0-R0-2', selectable: true });
    expect(views().at(-1)).toMatchObject({ level: 'overview', selectable: true });
    await handle({ type: 'select', seatIndex: k });
    expect(posted.filter((m) => m.type === 'selection').at(-1)).toMatchObject({ seatIndexes: [k] });
  });
});
