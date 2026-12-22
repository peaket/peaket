// 좌석 상태가 옛 값에 머물지 않게 하는 두 길(ADR-0514, docs/frontend.md §5.2, 계획 docs/review/plans/FIX-seat-refresh-2026-12-22.md SR-01~07·10, FE-T11):
// 확대해서 보는 동안의 30초 전체 스냅샷과, 경합 409 뒤의 구역 스냅샷(resyncSeats). 구역마다 견주는 규칙의 세부는 full-snapshot.test.ts에 있다.
// 가짜 서버가 좌석 상태의 원본을 들고, 시험이 변경분을 소켓에 넣지 않으면 그 변경분은 잃은 것이다. 결과는 화면이 받는 값(누른 답·목록·그린 색)으로 본다.
import { describe, expect, it } from 'vitest';
import type { SeatMapColumnsFile } from '../src/layout';
import { seatStyle } from '../src/paint';
import { encodeHeartbeat } from '../src/wire';
import { encodeDelta, encodeSnapshot, makeLayout } from './fixtures';
import { EXPIRES_AT, setup, STREAM_URL, TOKEN, type Posted } from './stream-harness';

/** 시험이 보는 좌석(구역 안 거리): 6번째 열의 가운데. 미니맵에 가리지 않는다 */
const SEAT = 110;
/** 목록의 상태 코드(docs/frontend.md §4.7 sectionState): 0 가능, 1 다른 분 선택, 3 판매(스냅샷의 점유도 이 모양이다) */
const LIST = { available: 0, held: 1, taken: 3 } as const;

/** 스냅샷 요청의 답을 바꿔 치우는 함수. res는 요청을 받은 때의 서버 상태를 실은 답이다 */
type Answer = (res: Response) => Promise<Response>;

/** 좌석 상태의 원본을 든 가짜 서버. 좌석이 바뀔 때마다 구역 번호가 하나 오른다 */
function seatServer(layout: SeatMapColumnsFile) {
  const occupied: boolean[] = Array.from({ length: layout.seatCount }, () => false);
  const version = layout.sections.map(() => 1);
  /** 받은 스냅샷 요청(section null이 전체 스냅샷). at은 가짜 시각이다 */
  const requests: Array<{ at: number; section: number | null; token: string | null }> = [];
  /** 다음 전체 스냅샷 요청부터 차례로 쓰는 답. 비면 바로 답한다 */
  const fullAnswers: Answer[] = [];
  /** 다음 구역 스냅샷 요청부터 차례로 쓰는 답. 비면 hold를 따른다 */
  const sectionAnswers: Answer[] = [];
  /** true면 구역 스냅샷 요청을 붙들어 heldSections에 넣고, 시험이 놓을 때 답한다 */
  const hold = { sections: false };
  const heldSections: Array<{ section: number; release: () => void }> = [];
  const binary = (u8: Uint8Array) => new Response(new Uint8Array(u8));
  const range = (section: number) => layout.sections[section]!.seatIndexRange;
  return {
    requests,
    fullAnswers,
    sectionAnswers,
    hold,
    heldSections,
    seatId: (section: number, offset: number) => layout.sections[section]!.seats.seatId[offset]!,
    /** 좌석 하나를 점유로 만들거나 푼다. 돌려주는 변경분을 소켓에 넣지 않으면 화면은 그 변경을 잃는다 */
    change(section: number, offset: number, taken: boolean): Uint8Array {
      occupied[range(section).from + offset] = taken;
      version[section]! += 1;
      return encodeDelta({ seatEpoch: 1, sections: [{ index: section, version: version[section]!, changes: [[offset, taken ? 1 : 0]] }] });
    },
    async fetch(url: string, init: RequestInit, at: number): Promise<Response> {
      if (url.endsWith('.json')) return new Response(JSON.stringify(layout));
      const q = new URL(url).searchParams.get('section');
      const section = q === null ? null : Number(q);
      requests.push({ at, section, token: new Headers(init.headers).get('x-admission-token') });
      if (section === null) {
        const res = binary(encodeSnapshot({ layoutVersion: layout.layoutVersion, seatEpoch: 1, sections: version.map((v, s) => [s, v] as [number, number]), occupied }));
        const answer = fullAnswers.shift();
        return answer ? answer(res) : res;
      }
      const { from, to } = range(section);
      const res = binary(encodeSnapshot({ flags: 1, layoutVersion: layout.layoutVersion, seatEpoch: 1, sections: [[section, version[section]!]], occupied: occupied.slice(from, to + 1) }));
      const answer = sectionAnswers.shift();
      if (answer) return answer(res);
      if (!hold.sections) return res;
      return new Promise((resolve) => heldSections.push({ section, release: () => resolve(res) }));
    },
  };
}

/** 첫 그림을 그리고 연결이 live인 좌석 화면. 시각은 첫 전체 스냅샷을 청한 때를 0으로 센다. firstAnswerMs는 첫 스냅샷의 답이 오기까지 걸리는 시간이다 */
async function stage(o: { layout?: SeatMapColumnsFile; firstAnswerMs?: number } = {}) {
  const layout = o.layout ?? makeLayout({ sections: 4, rows: 10, perRow: 20, jitter: false });
  const server = seatServer(layout);
  const s = setup({ layout, fetch: server.fetch });
  const wait = o.firstAnswerMs;
  if (wait !== undefined) server.fullAnswers.push((res) => new Promise((resolve) => void s.t.setTimer(() => resolve(res), wait)));
  const started = s.ready();
  if (wait !== undefined) await s.t.advance(wait);
  await started;
  const zero = server.requests[0]!.at;
  const lastOf = (type: string): Posted => {
    const m = s.posted.filter((x) => x.type === type).at(-1);
    if (!m) throw new Error(`${type} 메시지가 없다`);
    return m;
  };
  /** 좌석 가운데의 화면 점(화면이 받은 카메라로 센다) */
  const pointOf = (section: number, offset: number) => {
    const cam = lastOf('view').camera as { scale: number; tx: number; ty: number };
    const { x, y } = layout.sections[section]!.seats;
    return { x: x[offset]! * cam.scale + cam.tx, y: y[offset]! * cam.scale + cam.ty };
  };
  const self = {
    ...s,
    server,
    now: () => s.t.now() - zero,
    /** 서버가 하트비트를 보내는 동안 ms만큼 흐른다(35초 무프레임으로 끊기지 않게 10초마다 보낸다) */
    async live(ms: number) {
      for (let left = ms; left > 0; left -= 10_000) {
        await s.t.advance(Math.min(left, 10_000));
        s.sockets.at(-1)!.frame(encodeHeartbeat(s.t.now(), 0));
        await s.t.flush();
      }
    },
    /** 첫 전체 스냅샷부터 센 시각까지 흐른다 */
    liveTo: (at: number) => self.live(at - self.now()),
    /** 변경분을 화면에 전한다 */
    async deliver(frame: Uint8Array) {
      s.sockets.at(-1)!.frame(frame);
      await s.t.flush();
    },
    /** 전체 스냅샷을 청한 시각들 */
    full: () => server.requests.filter((r) => r.section === null).map((r) => r.at - zero),
    /** 청한 구역 스냅샷들(청한 차례) */
    sectionRequests: () => server.requests.flatMap((r) => (r.section === null ? [] : [r.section])),
    errors: () => s.posted.filter((m) => m.type === 'error'),
    /** 마지막에 그 좌석 자리에 칠한 안쪽 색 */
    drawnFill(section: number, offset: number): unknown {
      const p = pointOf(section, offset);
      const { calls } = s.ctx;
      for (let i = calls.length - 1; i >= 0; i--) {
        const [name, x, y] = calls[i]!;
        const fill = calls[i + 2];
        if (name === 'arc' && Math.abs(Number(x) - p.x) < 0.01 && Math.abs(Number(y) - p.y) < 0.01 && fill?.[0] === 'fill') return fill[1];
      }
      throw new Error('그 좌석을 그린 적이 없다');
    },
    /** 그 좌석을 눌렀을 때 고를 수 있다고 답하는가 */
    async selectable(section: number, offset: number): Promise<unknown> {
      await s.handle({ type: 'pointer', kind: 'up', ...pointOf(section, offset) });
      const hit = lastOf('hit');
      expect(hit.seatId).toBe(server.seatId(section, offset));
      return hit.selectable;
    },
    /** 접근성 목록이 보는 그 좌석의 상태와 구역 번호(목록을 열었다 닫는다) */
    async listed(section: number, offset: number): Promise<{ state: number; version: unknown }> {
      await s.handle({ type: 'listSection', section });
      const m = lastOf('sectionState');
      await s.handle({ type: 'listSection', section: null });
      return { state: (m.states as Uint8Array)[offset]!, version: m.version };
    },
  };
  return self;
}

type Stage = Awaited<ReturnType<typeof stage>>;

/** 구역 0으로 확대해 1초 머문다(구독 시작과 그 구역의 첫 스냅샷까지) */
async function zoomIn(s: Stage) {
  await s.handle({ type: 'focusSection', section: 0 });
  await s.live(1_000);
  expect(s.sections().at(-1)).toMatchObject({ visible: [0], subscribed: [0] });
  expect(s.lastConnection()).toMatchObject({ state: 'live' });
}

const refused = (status: number): Answer => async () => new Response(null, { status });
const unavailable: Answer = async () => new Response('{"type":"about:blank"}', { status: 503, headers: { 'content-type': 'application/problem+json' } });
const offline: Answer = async () => Promise.reject(new TypeError('fetch failed'));

const fillOf = (state: 'available' | 'sold') => seatStyle(state, 'light').fill;

describe('FE-T11 SR-01 잃은 마지막 변경분은 30초 안에 화면에 맞는다', () => {
  it('[FE-T11] SR-01 ① 가능 → 점유 변경분을 잃고 뒤 변경분이 없어도, 잃은 때부터 30초 안에 그 좌석을 고를 수 없는 좌석으로 보인다', async () => {
    const s = await stage();
    await zoomIn(s);
    expect(await s.selectable(0, SEAT)).toBe(true);
    expect(s.drawnFill(0, SEAT)).toBe(fillOf('available'));
    const sections = s.sectionRequests();

    s.server.change(0, SEAT, true);
    await s.live(30_000);

    expect(s.drawnFill(0, SEAT)).toBe(fillOf('sold'));
    expect(await s.selectable(0, SEAT)).toBe(false);
    expect(await s.listed(0, SEAT)).toEqual({ state: LIST.taken, version: 2 });
    // 구역 스냅샷은 부르지 않는다
    expect(s.sectionRequests()).toEqual(sections);
    expect(s.errors()).toEqual([]);
  });

  it('[FE-T11] SR-01 ② 점유 → 가능 변경분을 30초 갱신 바로 뒤에 잃어도, 잃은 때부터 30초 안에 다시 고를 수 있는 좌석으로 보인다', async () => {
    const s = await stage();
    await zoomIn(s);
    await s.deliver(s.server.change(0, SEAT, true));
    expect(await s.selectable(0, SEAT)).toBe(false);
    const sections = s.sectionRequests();
    await s.liveTo(30_001);
    expect(await s.listed(0, SEAT)).toEqual({ state: LIST.held, version: 2 });

    s.server.change(0, SEAT, false);
    await s.live(30_000);

    expect(s.drawnFill(0, SEAT)).toBe(fillOf('available'));
    expect(await s.selectable(0, SEAT)).toBe(true);
    expect(await s.listed(0, SEAT)).toEqual({ state: LIST.available, version: 3 });
    expect(s.sectionRequests()).toEqual(sections);
  });
});

describe('FE-T11 SR-02 좌석 단계의 전체 스냅샷 간격은 30초를 넘지 않는다', () => {
  it('[FE-T11] SR-02 ① 첫 그림의 스냅샷부터 세어 29,999ms에는 0번, 30,000ms에 1번, 60,000ms에 2번 청한다', async () => {
    const s = await stage();
    await zoomIn(s);
    await s.liveTo(29_999);
    expect(s.full()).toEqual([0]);
    await s.liveTo(30_000);
    expect(s.full()).toEqual([0, 30_000]);
    await s.liveTo(59_999);
    expect(s.full()).toEqual([0, 30_000]);
    await s.liveTo(60_000);
    expect(s.full()).toEqual([0, 30_000, 60_000]);
    expect(s.server.requests.map((r) => r.token)).toEqual(s.server.requests.map(() => TOKEN));
  });

  it('[FE-T11] SR-02 ② 전체 보기에서 확대로 넘어오면 전체 보기 갱신에서 마지막으로 청한 때부터 30초를 센다', async () => {
    const s = await stage();
    await s.liveTo(10_000);
    expect(s.full()).toEqual([0, 5_000, 10_000]);
    await zoomIn(s);
    await s.liveTo(39_999);
    expect(s.full()).toEqual([0, 5_000, 10_000]);
    await s.liveTo(40_000);
    expect(s.full()).toEqual([0, 5_000, 10_000, 40_000]);
  });

  it('[FE-T11] SR-02 ③ 5초 차례가 어긋나도 청한 간격이 30초를 넘지 않고, 25초가 지나기 전에는 청하지 않는다', async () => {
    // 첫 스냅샷 2초 뒤 확대, 전체 보기 갱신(10초) 2초·4.9초 뒤 확대
    for (const [zoomAt, last] of [[2_000, 0], [12_000, 10_000], [14_900, 10_000]] as const) {
      const s = await stage();
      await s.liveTo(zoomAt);
      expect(s.full().at(-1)).toBe(last);
      await zoomIn(s);
      await s.liveTo(130_000);
      const times = [...s.full().filter((at) => at >= last), s.now()];
      const gaps = times.slice(1).map((at, i) => at - times[i]!);
      expect(Math.max(...gaps), `확대 ${zoomAt}ms, 청한 시각 ${times.join(' ')}`).toBeLessThanOrEqual(30_000);
      // 다음 5초 차례까지 기다려도 30초를 넘기지 않으면 아직 청하지 않는다. 마지막 칸은 관찰을 끝낸 시각까지라 뺀다
      expect(Math.min(...gaps.slice(0, -1)), `확대 ${zoomAt}ms, 청한 시각 ${times.join(' ')}`).toBeGreaterThan(25_000);
    }
  });

  it('[FE-T11] SR-02 ④ 보이는 구역이 16개를 넘으면 5초마다 하나씩 구역 스냅샷을 받되, 전체 스냅샷을 청하는 차례에는 구역 스냅샷을 청하지 않는다', async () => {
    // 구역 20개를 같은 자리에 겹쳐 모두 보이게 한다: 16개는 구독하고 4개는 돌아가며 받는다
    const s = await stage({ layout: makeLayout({ sections: 20, rows: 5, perRow: 20, gap: -1100, jitter: false }) });
    await s.handle({ type: 'focusSection', section: 0 });
    await s.live(1_000);
    const last = s.sections().at(-1)!;
    const visible = last.visible as number[];
    const subscribed = last.subscribed as number[];
    expect(visible).toHaveLength(20);
    expect(subscribed).toHaveLength(16);
    const rest = visible.filter((x) => !subscribed.includes(x)).sort((a, b) => a - b);
    const base = s.sectionRequests().length;
    const rotated = () => s.sectionRequests().slice(base);

    await s.liveTo(29_999);
    // 5·10·15·20·25초 차례: 넷을 한 바퀴 돌고 하나 더
    expect(rotated()).toHaveLength(5);
    expect(rotated().slice(0, 4).sort((a, b) => a - b)).toEqual(rest);
    expect(s.full()).toEqual([0]);

    await s.liveTo(30_000);
    expect(s.full()).toEqual([0, 30_000]);
    expect(rotated()).toHaveLength(5);

    await s.liveTo(35_000);
    expect(s.full()).toEqual([0, 30_000]);
    expect(rotated()).toHaveLength(6);
  });

  it('[FE-T11] SR-02 ⑤ 연결이 끊긴 동안은 5초마다 그대로 받고, 다시 live가 되면 그때 마지막으로 청한 때부터 30초를 센다', async () => {
    const s = await stage();
    await zoomIn(s);
    await s.liveTo(12_000);
    s.sockets[0]!.drop(1013);
    await s.t.advance(8_000);
    expect(s.lastConnection()).toMatchObject({ state: 'reconnecting' });
    expect(s.full()).toEqual([0, 15_000, 20_000]);
    s.sockets.at(-1)!.open();
    await s.t.flush();
    expect(s.lastConnection()).toMatchObject({ state: 'live' });
    await s.liveTo(49_999);
    expect(s.full()).toEqual([0, 15_000, 20_000]);
    await s.liveTo(50_000);
    expect(s.full()).toEqual([0, 15_000, 20_000, 50_000]);
  });

  it('[FE-T11] SR-02 ⑥ 전체 보기로 나갔다 바로 다시 확대해 5초를 새로 세어도, 첫 차례는 마지막 전체 스냅샷부터 30초보다 늦지 않다', async () => {
    // 한 번 오간 경우(26초에 나가 27초에 확대)와 그 뒤 한 번 더 오간 경우
    for (const trips of [[26_000], [26_000, 28_000]]) {
      const s = await stage();
      await zoomIn(s);
      for (const at of trips) {
        await s.liveTo(at);
        await s.handle({ type: 'fit' });
        await s.liveTo(at + 1_000);
        await s.handle({ type: 'focusSection', section: 0 });
      }
      await s.liveTo(29_999);
      expect(s.full(), `${trips.length}번`).toEqual([0]);
      await s.liveTo(30_000);
      expect(s.full(), `${trips.length}번`).toEqual([0, 30_000]);
      await s.liveTo(59_999);
      expect(s.full(), `${trips.length}번`).toEqual([0, 30_000]);
      await s.liveTo(60_000);
      expect(s.full(), `${trips.length}번`).toEqual([0, 30_000, 60_000]);
    }
  });

  it('[FE-T11] SR-02 ⑦ 답이 6초 늦게 와도 답이 온 때가 아니라 청한 때부터 30초를 센다', async () => {
    const s = await stage();
    await zoomIn(s);
    let release = () => {};
    s.server.fullAnswers.push((res) => new Promise((resolve) => (release = () => resolve(res))));
    await s.liveTo(36_000);
    release();
    await s.t.flush();
    await s.liveTo(59_999);
    expect(s.full()).toEqual([0, 30_000]);
    await s.liveTo(60_000);
    expect(s.full()).toEqual([0, 30_000, 60_000]);
  });

  it('[FE-T11] SR-02 ⑧ 첫 스냅샷의 답이 3초 늦어 첫 그림이 늦어도, 첫 스냅샷을 청한 때부터 30초 안에 다시 청한다', async () => {
    const s = await stage({ firstAnswerMs: 3_000 });
    expect(s.now()).toBe(3_000);
    await zoomIn(s);
    await s.liveTo(25_000);
    expect(s.full()).toEqual([0]);
    await s.liveTo(30_000);
    expect(s.full()).toHaveLength(2);
  });

  it('[FE-T11] SR-02 ⑨ 전체 보기에서 실패한 요청은 세지 않아, 확대한 뒤에도 마지막으로 성공한 때부터 30초 안에 다시 청한다', async () => {
    const s = await stage();
    await s.liveTo(5_000);
    s.server.fullAnswers.push(unavailable);
    await s.liveTo(10_000);
    expect(s.full()).toEqual([0, 5_000, 10_000]);
    s.server.change(0, SEAT + 1, true);
    await s.liveTo(11_000);
    // 구독을 시작하며 받는 구역 스냅샷은 이 변경을 담는다. 그 뒤의 변경분을 잃는다
    await zoomIn(s);
    s.server.change(0, SEAT, true);
    await s.liveTo(35_000);
    expect(s.full().length).toBeGreaterThan(3);
    expect(await s.listed(0, SEAT)).toEqual({ state: LIST.taken, version: 3 });
    expect(s.errors()).toEqual([]);
  });
});

describe('FE-T11 SR-03 Worker를 거친 구역마다 견주기', () => {
  it('[FE-T11] SR-03 ⑦ 구독 중인 두 구역 가운데 하나만 스냅샷보다 앞선 번호여도, 옆 구역의 잃은 변경분은 맞고 앞선 구역은 되돌아가지 않는다', async () => {
    const s = await stage();
    // 구역 0과 1의 경계를 가운데에 두고 두 구역이 모두 화면 폭의 1/3 이상 보이게 한다
    await s.handle({ type: 'camera', zoom: 2.15, x: 1_102, y: 575 });
    await s.live(1_000);
    expect(s.sections().at(-1)).toMatchObject({ visible: [0, 1], subscribed: [0, 1] });
    const sections = s.sectionRequests();
    s.server.change(1, SEAT, true);

    // 30초에 청한 스냅샷의 답이 오기 전에 구역 0의 변경분이 먼저 온다
    let release = () => {};
    s.server.fullAnswers.push((res) => new Promise((resolve) => (release = () => resolve(res))));
    await s.liveTo(30_000);
    expect(s.full()).toEqual([0, 30_000]);
    await s.deliver(s.server.change(0, SEAT, true));
    expect(await s.listed(0, SEAT)).toEqual({ state: LIST.held, version: 2 });
    release();
    await s.t.flush();

    expect(await s.listed(1, SEAT)).toEqual({ state: LIST.taken, version: 2 });
    expect(await s.selectable(1, SEAT)).toBe(false);
    expect(await s.listed(0, SEAT)).toEqual({ state: LIST.held, version: 2 });
    // 앞선 구역의 번호가 되돌아가지 않아 다음 변경분이 건너뜀으로 보이지 않는다
    await s.deliver(s.server.change(0, SEAT + 1, true));
    expect(await s.listed(0, SEAT + 1)).toEqual({ state: LIST.held, version: 3 });
    expect(s.sectionRequests()).toEqual(sections);
  });
});

describe('FE-T11 SR-04 30초 전체 스냅샷의 실패', () => {
  const failures: Array<[string, Answer]> = [
    ['503', unavailable],
    ['통신 오류', offline],
  ];

  it('[FE-T11] SR-04 ① 503이나 통신 오류면 될 때까지 5초 차례마다 다시 청하고, 화면에 오류를 내지 않는다', async () => {
    for (const [name, fail] of failures) {
      const s = await stage();
      await zoomIn(s);
      s.server.change(0, SEAT, true);
      s.server.fullAnswers.push(fail, fail);
      await s.liveTo(34_999);
      expect(s.full(), name).toEqual([0, 30_000]);
      await s.liveTo(35_000);
      expect(s.full(), name).toEqual([0, 30_000, 35_000]);
      expect((await s.listed(0, SEAT)).state, name).toBe(LIST.available);
      await s.liveTo(40_000);
      expect(s.full(), name).toEqual([0, 30_000, 35_000, 40_000]);
      expect(await s.listed(0, SEAT), name).toEqual({ state: LIST.taken, version: 2 });
      // 되고 나면 마지막으로 청한 때부터 다시 30초를 센다
      await s.liveTo(69_999);
      expect(s.full(), name).toEqual([0, 30_000, 35_000, 40_000]);
      await s.liveTo(70_000);
      expect(s.full(), name).toEqual([0, 30_000, 35_000, 40_000, 70_000]);
      expect(s.errors(), name).toEqual([]);
    }
  });

  it('[FE-T11] SR-04 ② 실패가 다음 차례를 넘겨 늦게 오면 그 사이에는 겹쳐 청하지 않고, 실패한 뒤 첫 5초 차례에 다시 청한다', async () => {
    const s = await stage();
    await zoomIn(s);
    s.server.change(0, SEAT, true);
    let fail = () => {};
    s.server.fullAnswers.push(() => new Promise((_, reject) => (fail = () => reject(new TypeError('fetch failed')))));
    await s.liveTo(37_000);
    expect(s.full()).toEqual([0, 30_000]);
    fail();
    await s.t.flush();
    await s.liveTo(39_999);
    expect(s.full()).toEqual([0, 30_000]);
    await s.liveTo(40_000);
    expect(s.full()).toEqual([0, 30_000, 40_000]);
    expect(await s.listed(0, SEAT)).toEqual({ state: LIST.taken, version: 2 });
    expect(s.errors()).toEqual([]);
  });

  it('[FE-T11] SR-04 ③ 401·403이면 그 상태를 실은 오류를 한 번 알리고 더 청하지 않는다', async () => {
    for (const status of [401, 403]) {
      const s = await stage();
      await zoomIn(s);
      const sections = s.sectionRequests();
      s.server.fullAnswers.push(refused(status));
      await s.liveTo(30_000);
      expect(s.errors(), String(status)).toMatchObject([{ source: 'snapshot', status }]);
      await s.liveTo(100_000);
      expect(s.errors(), String(status)).toHaveLength(1);
      expect(s.full(), String(status)).toEqual([0, 30_000]);
      expect(s.sectionRequests(), String(status)).toEqual(sections);
    }
  });

  /** 첫 401·403을 받는 자리. 돌려줄 때 화면은 오류를 한 번 알렸고 연결은 live다 */
  const deniedWhile: Array<[string, (s: Stage, status: number) => Promise<void>]> = [
    [
      '좌석 단계',
      async (s, status) => {
        await zoomIn(s);
        s.server.fullAnswers.push(refused(status));
        await s.liveTo(30_000);
        expect(s.full()).toEqual([0, 30_000]);
      },
    ],
    [
      '전체 보기',
      async (s, status) => {
        s.server.fullAnswers.push(refused(status));
        await s.liveTo(5_000);
        expect(s.full()).toEqual([0, 5_000]);
      },
    ],
    [
      '끊긴 동안',
      async (s, status) => {
        await zoomIn(s);
        await s.liveTo(12_000);
        s.server.fullAnswers.push(refused(status));
        s.sockets[0]!.drop(1013);
        await s.t.advance(3_000);
        expect(s.full()).toEqual([0, 15_000]);
        // 다시 붙는 중에 지도를 움직여도, 연결이 다시 live가 되어도 더 청하지 않는다
        await s.handle({ type: 'pan', dx: 5, dy: 0 });
        await s.t.advance(6_000);
        expect(s.lastConnection()).toMatchObject({ state: 'reconnecting' });
        s.sockets.at(-1)!.open();
        await s.t.flush();
      },
    ],
  ];
  const moves: Array<[string, (s: Stage) => Promise<void>]> = [
    ['끌기', (s) => s.handle({ type: 'pan', dx: 5, dy: 0 })],
    ['확대', (s) => s.handle({ type: 'zoomBy', factor: 1.1 })],
    ['전체 보기', (s) => s.handle({ type: 'fit' })],
    ['구역으로 확대', (s) => s.handle({ type: 'focusSection', section: 0 })],
    [
      '숨겼다 보이기',
      async (s) => {
        await s.handle({ type: 'visibility', visible: false });
        await s.live(1_000);
        await s.handle({ type: 'visibility', visible: true });
      },
    ],
  ];

  it('[FE-T11] SR-04 ④ 401·403을 받은 뒤에는 어느 단계에서 받았든 끌기·확대·전체 보기·다시 보이기에도 더 청하지 않고 오류도 더 내지 않는다', async () => {
    for (const status of [401, 403]) {
      for (const [where, deny] of deniedWhile) {
        const s = await stage();
        await deny(s, status);
        expect(s.lastConnection(), `${status} ${where}`).toMatchObject({ state: 'live' });
        const asked = s.full();
        for (const [move, act] of moves) {
          await act(s);
          // 다시 켜졌다면 어느 단계든 30초 안에 청한다
          await s.live(31_000);
          expect(s.full(), `${status} ${where} 뒤 ${move}`).toEqual(asked);
          expect(s.errors(), `${status} ${where} 뒤 ${move}`).toMatchObject([{ source: 'snapshot', status }]);
        }
      }
    }
  });

  it('[FE-T11] SR-04 ⑤ 401·403으로 멈춘 뒤 다시 init하면 전체 보기의 5초 갱신과 좌석 단계의 30초 갱신이 살아난다', async () => {
    for (const status of [401, 403]) {
      for (const [where, deny] of deniedWhile) {
        const name = `${status} ${where}`;
        const s = await stage();
        await deny(s, status);
        const before = s.full().length;
        await s.ready();
        const from = s.now();
        const asked = () => s.full().slice(before).map((at) => at - from);
        expect(asked(), name).toEqual([0]);
        await s.liveTo(from + 5_000);
        expect(asked(), name).toEqual([0, 5_000]);
        await zoomIn(s);
        await s.liveTo(from + 34_999);
        expect(asked(), name).toEqual([0, 5_000]);
        await s.liveTo(from + 35_000);
        expect(asked(), name).toEqual([0, 5_000, 35_000]);
        expect(s.errors(), name).toHaveLength(1);
      }
    }
  });

  it('[FE-T11] SR-04 ⑥ 마지막 요청이 실패했으면 전체 보기로 나갔다 다시 확대해도 당겨 청하지 않고, 확대한 때부터 5초 뒤에 청한다', async () => {
    // 좌석 단계의 30초 요청이 실패한 뒤 두 번 오간다
    const seats = await stage();
    await zoomIn(seats);
    seats.server.fullAnswers.push(unavailable);
    await seats.liveTo(31_000);
    for (const at of [31_000, 33_000]) {
      await seats.liveTo(at);
      await seats.handle({ type: 'fit' });
      await seats.liveTo(at + 1_000);
      await seats.handle({ type: 'focusSection', section: 0 });
    }
    await seats.liveTo(38_999);
    expect(seats.full()).toEqual([0, 30_000]);
    await seats.liveTo(39_000);
    expect(seats.full()).toEqual([0, 30_000, 39_000]);

    // 전체 보기에서 10초부터 30초까지 잇따라 실패한다. 마지막으로 성공한 때(5초)부터 30초인 35초로 당기지 않는다
    const overview = await stage();
    await overview.liveTo(5_000);
    overview.server.fullAnswers.push(...Array.from({ length: 5 }, () => offline));
    await overview.liveTo(31_000);
    const asked = [0, 5_000, 10_000, 15_000, 20_000, 25_000, 30_000];
    expect(overview.full()).toEqual(asked);
    await overview.handle({ type: 'focusSection', section: 0 });
    await overview.liveTo(35_999);
    expect(overview.full()).toEqual(asked);
    await overview.liveTo(36_000);
    expect(overview.full()).toEqual([...asked, 36_000]);
  });
});

describe('FE-T11 SR-05 숨긴 탭', () => {
  it('[FE-T11] SR-05 ① 짧게 숨겼다 보이면 그때는 청하지 않고, 마지막 전체 스냅샷부터 30초를 넘기기 전에 한 번 청한다', async () => {
    const s = await stage();
    await zoomIn(s);
    await s.liveTo(10_000);
    await s.handle({ type: 'visibility', visible: false });
    await s.liveTo(12_000);
    await s.handle({ type: 'visibility', visible: true });
    await s.liveTo(25_000);
    expect(s.full()).toEqual([0]);
    await s.liveTo(30_000);
    expect(s.full()).toHaveLength(2);
  });

  it('[FE-T11] SR-05 ② 다시 보인 때가 마지막 전체 스냅샷부터 25,000ms면 그때는 청하지 않고, 25,001ms면 바로 한 번 청한다', async () => {
    const shownAt = async (at: number) => {
      const s = await stage();
      await zoomIn(s);
      await s.liveTo(20_000);
      await s.handle({ type: 'visibility', visible: false });
      await s.liveTo(at);
      expect(s.full()).toEqual([0]);
      await s.handle({ type: 'visibility', visible: true });
      await s.t.flush();
      return s;
    };
    const onTime = await shownAt(25_000);
    expect(onTime.full()).toEqual([0]);
    await onTime.liveTo(30_000);
    expect(onTime.full()).toEqual([0, 30_000]);

    const late = await shownAt(25_001);
    expect(late.full()).toEqual([0, 25_001]);
  });

  it('[FE-T11] SR-05 ③ 오래 숨긴 동안에는 청하지 않고, 다시 보이면 바로 한 번 받아 잃은 변경분을 맞춘 뒤 그때부터 30초를 센다', async () => {
    const s = await stage();
    await zoomIn(s);
    await s.liveTo(10_000);
    await s.handle({ type: 'visibility', visible: false });
    s.server.change(0, SEAT, true);
    await s.liveTo(100_000);
    expect(s.full()).toEqual([0]);

    await s.handle({ type: 'visibility', visible: true });
    await s.t.flush();
    expect(s.full()).toEqual([0, 100_000]);
    expect(await s.selectable(0, SEAT)).toBe(false);
    await s.liveTo(129_999);
    expect(s.full()).toEqual([0, 100_000]);
    await s.liveTo(130_000);
    expect(s.full()).toEqual([0, 100_000, 130_000]);
  });

  /** 30초에 청한 전체 스냅샷의 답을 붙들어 둔 채 탭을 숨긴다. 잃은 변경분이 하나 있다. to는 놓을 때의 답이다(없으면 성공) */
  async function hiddenWhileAsking(to: Answer = async (res) => res) {
    const s = await stage();
    await zoomIn(s);
    s.server.change(0, SEAT, true);
    const answer = { release: () => {} };
    s.server.fullAnswers.push((res) => new Promise((resolve) => (answer.release = () => resolve(to(res)))));
    await s.liveTo(30_000);
    expect(s.full()).toEqual([0, 30_000]);
    await s.handle({ type: 'visibility', visible: false });
    return { s, answer };
  }

  it('[FE-T11] SR-05 ④ 숨긴 사이에 온 답은 버리고 세지 않아, 다시 보이면 바로 다시 청하고 그때부터 30초를 센다', async () => {
    const { s, answer } = await hiddenWhileAsking();
    answer.release();
    await s.t.flush();
    expect((await s.listed(0, SEAT)).state).toBe(LIST.available);
    await s.liveTo(31_000);
    expect(s.full()).toEqual([0, 30_000]);
    await s.handle({ type: 'visibility', visible: true });
    await s.t.flush();
    expect(s.full()).toEqual([0, 30_000, 31_000]);
    expect(await s.listed(0, SEAT)).toEqual({ state: LIST.taken, version: 2 });
    await s.liveTo(60_999);
    expect(s.full()).toEqual([0, 30_000, 31_000]);
    await s.liveTo(61_000);
    expect(s.full()).toEqual([0, 30_000, 31_000, 61_000]);
  });

  it('[FE-T11] SR-05 ⑤ 숨겼다 다시 보인 뒤에 온 답은 버리지 않고 반영하며, 다시 보인 때 겹쳐 청하지 않는다', async () => {
    const { s, answer } = await hiddenWhileAsking();
    await s.liveTo(31_000);
    await s.handle({ type: 'visibility', visible: true });
    await s.liveTo(32_000);
    answer.release();
    await s.t.flush();
    expect(s.full()).toEqual([0, 30_000]);
    expect(await s.listed(0, SEAT)).toEqual({ state: LIST.taken, version: 2 });
  });

  it('[FE-T11] SR-05 ⑥ 숨긴 사이에 503이 와도 세지 않아, 다시 보이면 바로 다시 청하고 오류는 내지 않는다', async () => {
    const { s, answer } = await hiddenWhileAsking(unavailable);
    answer.release();
    await s.t.flush();
    await s.liveTo(31_000);
    expect(s.full()).toEqual([0, 30_000]);
    await s.handle({ type: 'visibility', visible: true });
    await s.t.flush();
    expect(s.full()).toEqual([0, 30_000, 31_000]);
    expect(await s.listed(0, SEAT)).toEqual({ state: LIST.taken, version: 2 });
    expect(s.errors()).toEqual([]);
  });
});

describe('FE-T11 SR-06 열린 접근성 좌석 목록', () => {
  it('[FE-T11] SR-06 ① 목록이 열려 있으면 30초 갱신 뒤 그 구역의 상태를 다시 보낸다', async () => {
    const s = await stage();
    await zoomIn(s);
    await s.handle({ type: 'listSection', section: 0 });
    const lists = () => s.posted.filter((m) => m.type === 'sectionState');
    expect(lists()).toHaveLength(1);
    s.server.change(0, SEAT, true);
    await s.liveTo(29_999);
    expect(lists()).toHaveLength(1);
    await s.liveTo(30_000);
    expect(lists()).toHaveLength(2);
    expect(lists()[1]).toMatchObject({ section: 0, version: 2 });
    expect((lists()[1]!.states as Uint8Array)[SEAT]).toBe(LIST.taken);
  });
});

describe('FE-T11 SR-07 resyncSeats: 경합에서 진 좌석의 구역을 바로 다시 받는다', () => {
  it('[FE-T11] SR-07 ① 좌석들이 든 구역마다 구역 스냅샷을 한 번 바로 청해 반영하고 다시 그린다(구독하지 않는 전체 보기에서도)', async () => {
    const s = await stage();
    expect(s.sections().at(-1)).toMatchObject({ visible: [], subscribed: [] });
    expect(s.drawnFill(0, SEAT)).toBe(fillOf('available'));
    s.server.change(0, SEAT, true);
    s.server.change(2, SEAT, true);
    s.server.change(3, SEAT, true);

    const seatIds = [s.server.seatId(0, SEAT), s.server.seatId(2, SEAT), s.server.seatId(0, SEAT + 1)];
    await s.handle({ type: 'resyncSeats', seatIds });
    await s.t.flush();

    // 시계를 돌리지 않았다: 바로 청한다. 같은 구역의 좌석 둘은 요청 하나다
    expect(s.now()).toBe(0);
    expect(s.sectionRequests().sort()).toEqual([0, 2]);
    expect(s.server.requests.map((r) => r.token)).toEqual([TOKEN, TOKEN, TOKEN]);
    expect(s.full()).toEqual([0]);
    for (const section of [0, 2]) {
      expect(s.drawnFill(section, SEAT), `구역 ${section}`).toBe(fillOf('sold'));
      expect(await s.selectable(section, SEAT), `구역 ${section}`).toBe(false);
      expect(await s.listed(section, SEAT), `구역 ${section}`).toEqual({ state: LIST.taken, version: 2 });
    }
    // 청하지 않은 구역은 그대로다
    expect(await s.listed(3, SEAT)).toEqual({ state: LIST.available, version: 1 });
    expect(s.errors()).toEqual([]);
  });

  it('[FE-T11] SR-07 ② 모르는 좌석 ID는 무시하고 아는 좌석의 구역만 청한다. 모두 모르는 ID면 청하지 않는다', async () => {
    const s = await stage();
    await s.handle({ type: 'resyncSeats', seatIds: ['없는-좌석', s.server.seatId(1, SEAT), 'S9-R0-0'] });
    await s.t.flush();
    expect(s.sectionRequests()).toEqual([1]);
    await s.handle({ type: 'resyncSeats', seatIds: ['없는-좌석'] });
    await s.t.flush();
    expect(s.sectionRequests()).toEqual([1]);
    expect(s.errors()).toEqual([]);
  });

  it('[FE-T11] SR-07 ③ 같은 구역 요청이 가는 중이면 몇 번을 받아도 겹쳐 보내지 않고 끝난 뒤 한 번만 더 청한다. 다른 구역은 바로 청한다', async () => {
    const s = await stage();
    s.server.hold.sections = true;
    for (const offset of [SEAT, SEAT + 1, SEAT]) await s.handle({ type: 'resyncSeats', seatIds: [s.server.seatId(0, offset)] });
    await s.t.flush();
    expect(s.sectionRequests()).toEqual([0]);
    await s.handle({ type: 'resyncSeats', seatIds: [s.server.seatId(1, SEAT)] });
    await s.t.flush();
    expect(s.sectionRequests()).toEqual([0, 1]);

    // 앞 요청이 상태를 읽은 뒤에 바뀐 좌석은 한 번 더 청한 답으로 맞는다
    s.server.change(0, SEAT, true);
    s.server.heldSections[0]!.release();
    await s.t.flush();
    expect(s.sectionRequests()).toEqual([0, 1, 0]);
    expect((await s.listed(0, SEAT)).state).toBe(LIST.available);
    s.server.heldSections[2]!.release();
    await s.t.flush();
    expect(await s.listed(0, SEAT)).toEqual({ state: LIST.taken, version: 2 });
    s.server.heldSections[1]!.release();
    await s.t.flush();
    expect(s.sectionRequests()).toEqual([0, 1, 0]);
  });

  it('[FE-T11] SR-07 ④ 구역 스냅샷을 기다리는 사이에 온 변경분을 옛 스냅샷이 덮지 않는다', async () => {
    const s = await stage();
    await zoomIn(s);
    s.server.change(0, SEAT, true);
    s.server.hold.sections = true;
    const before = s.sectionRequests().length;
    await s.handle({ type: 'resyncSeats', seatIds: [s.server.seatId(0, SEAT)] });
    await s.t.flush();
    const sections = s.sectionRequests();
    expect(sections.slice(before)).toEqual([0]);
    await s.deliver(s.server.change(0, SEAT + 1, true));
    s.server.heldSections[0]!.release();
    await s.t.flush();
    expect(await s.listed(0, SEAT)).toEqual({ state: LIST.taken, version: 3 });
    expect(await s.listed(0, SEAT + 1)).toEqual({ state: LIST.held, version: 3 });
    expect(s.sectionRequests()).toEqual(sections);
  });

  it('[FE-T11] SR-07 ⑤ seatIds는 1~64개다. 0개와 65개는 오류이고 청하지 않으며, 64개는 받는다', async () => {
    for (const count of [0, 65]) {
      const s = await stage();
      await s.handle({ type: 'resyncSeats', seatIds: Array.from({ length: count }, (_, i) => s.server.seatId(0, i)) });
      await s.t.flush();
      expect(s.errors(), `${count}개`).toHaveLength(1);
      expect(s.sectionRequests(), `${count}개`).toEqual([]);
    }
    for (const count of [1, 64]) {
      const s = await stage();
      await s.handle({ type: 'resyncSeats', seatIds: Array.from({ length: count }, (_, i) => s.server.seatId(0, i)) });
      await s.t.flush();
      expect(s.errors(), `${count}개`).toEqual([]);
      expect(s.sectionRequests(), `${count}개`).toEqual([0]);
    }
  });

  it('[FE-T11] SR-07 ⑥ 스트림을 열기 전(첫 그림 전·후)에는 아무 일도 하지 않고, 연 뒤에 밀린 것을 청하지도 않는다', async () => {
    const layout = makeLayout({ sections: 4, rows: 10, perRow: 20, jitter: false });
    const server = seatServer(layout);
    const s = setup({ layout, fetch: server.fetch });
    const resync = { type: 'resyncSeats', seatIds: [server.seatId(0, SEAT)] };
    await s.handle(resync);
    expect(s.posted).toEqual([]);
    await s.handle(s.init());
    const posted = s.posted.length;
    await s.handle(resync);
    await s.t.flush();
    expect(s.posted.slice(posted)).toEqual([]);
    expect(server.requests.map((r) => r.section)).toEqual([null]);

    await s.handle({ type: 'stream', url: STREAM_URL, expiresAtMs: EXPIRES_AT });
    s.sockets[0]!.open();
    await s.t.advance(1_000);
    expect(server.requests.map((r) => r.section)).toEqual([null]);
    // 연 뒤에 다시 받으면 청한다
    await s.handle(resync);
    await s.t.flush();
    expect(server.requests.map((r) => r.section)).toEqual([null, 0]);
  });
});

describe('FE-T11 SR-10 전체와 구역 어느 쪽이 401·403을 받든 한 번만 알리고 둘 다 멈춘다', () => {
  /** 답을 붙들었다가 release에 준 답으로 놓는다. 부르지 않은 요청을 놓으면 오류다 */
  function heldAnswer() {
    let go: ((to: Answer) => void) | undefined;
    const answer: Answer = (res) => new Promise((resolve) => (go = (to) => resolve(to(res))));
    return {
      answer,
      release(to: Answer) {
        if (!go) throw new Error('아직 청하지 않은 요청이다');
        go(to);
      },
    };
  }
  const ok: Answer = async (res) => res;
  const busy: Answer = async () => new Response(null, { status: 503 });
  /** 그 구역들의 좌석을 하나씩 실은 경합 메시지 */
  const resync = async (s: Stage, ...sections: number[]) => {
    await s.handle({ type: 'resyncSeats', seatIds: sections.map((section) => s.server.seatId(section, SEAT)) });
    await s.t.flush();
  };

  /** 스냅샷을 청하게 하는 일들. 앞에서 401·403을 받은 구역이 아닌 구역(1·2·3)을 써서, 그 구역만 멈춘 것과 가른다 */
  const triggers: Array<[string, (s: Stage) => Promise<void>]> = [
    ['가만히 있음', async () => {}],
    ['resyncSeats', (s) => resync(s, 3)],
    [
      '번호 건너뜀',
      async (s) => {
        s.server.change(2, SEAT, true);
        await s.deliver(s.server.change(2, SEAT + 1, true));
      },
    ],
    ['끌기', (s) => s.handle({ type: 'pan', dx: 5, dy: 0 })],
    ['확대', (s) => s.handle({ type: 'zoomBy', factor: 1.1 })],
    ['전체 보기', (s) => s.handle({ type: 'fit' })],
    [
      '새 구독',
      async (s) => {
        await s.handle({ type: 'focusSection', section: 1 });
        await s.live(1_000);
        expect(s.sections().at(-1)!.subscribed).toContain(1);
      },
    ],
    [
      '다시 연결',
      async (s) => {
        // 구독한 구역이 있어야 다시 붙을 때 그 구역을 다시 청하는 길을 지난다
        expect(s.sections().at(-1)!.subscribed).not.toEqual([]);
        const sockets = s.sockets.length;
        s.sockets.at(-1)!.drop(1013);
        await s.t.advance(6_000);
        expect(s.sockets).toHaveLength(sockets + 1);
        s.sockets.at(-1)!.open();
        await s.t.flush();
        expect(s.lastConnection()).toMatchObject({ state: 'live' });
      },
    ],
    [
      '숨겼다 보이기',
      async (s) => {
        await s.handle({ type: 'visibility', visible: false });
        await s.live(1_000);
        await s.handle({ type: 'visibility', visible: true });
      },
    ],
  ];
  /** 오류는 처음 것 하나뿐이고, 무엇을 해도 전체·구역 스냅샷을 더 청하지 않는다 */
  async function expectStopped(s: Stage, status: number, name: string) {
    expect(s.errors(), name).toMatchObject([{ source: 'snapshot', status }]);
    const asked = s.server.requests.length;
    for (const [what, act] of triggers) {
      await act(s);
      // 다시 켜졌다면 어느 단계든 30초 안에 청한다
      await s.live(31_000);
      expect(s.server.requests.slice(asked), `${name} 뒤 ${what}`).toEqual([]);
      expect(s.errors(), `${name} 뒤 ${what}`).toHaveLength(1);
    }
  }

  const sectionFirst: Array<[string, (s: Stage, status: number) => Promise<void>]> = [
    [
      'resyncSeats로 청한 구역',
      async (s, status) => {
        await zoomIn(s);
        s.server.sectionAnswers.push(refused(status));
        await resync(s, 0);
      },
    ],
    [
      '새로 구독한 구역',
      async (s, status) => {
        s.server.sectionAnswers.push(refused(status));
        await zoomIn(s);
      },
    ],
    [
      '전체 보기에서 청한 구역',
      async (s, status) => {
        s.server.sectionAnswers.push(refused(status));
        await resync(s, 0);
      },
    ],
  ];
  const fullFirst: Array<[string, (s: Stage, status: number) => Promise<void>]> = [
    [
      '좌석 단계의 전체',
      async (s, status) => {
        await zoomIn(s);
        s.server.fullAnswers.push(refused(status));
        await s.liveTo(30_000);
      },
    ],
    [
      '전체 보기의 전체',
      async (s, status) => {
        s.server.fullAnswers.push(refused(status));
        await s.liveTo(5_000);
      },
    ],
  ];

  it('[FE-T11] SR-10 ① 구역 스냅샷이 먼저 401·403을 받으면 한 번 알리고, 전체 스냅샷과 다른 구역의 스냅샷도 더 청하지 않는다', async () => {
    for (const status of [401, 403]) {
      for (const [where, deny] of sectionFirst) {
        const s = await stage();
        await deny(s, status);
        await expectStopped(s, status, `${status} ${where}`);
      }
    }
  });

  it('[FE-T11] SR-10 ② 전체 스냅샷이 먼저 401·403을 받으면 한 번 알리고, 구역 스냅샷도 더 청하지 않는다', async () => {
    for (const status of [401, 403]) {
      for (const [where, deny] of fullFirst) {
        const s = await stage();
        await deny(s, status);
        await expectStopped(s, status, `${status} ${where}`);
      }
    }
  });

  it('[FE-T11] SR-10 ③ 전체 하나와 구역 둘이 함께 가던 중에 차례로 401·403을 받아도, 어느 쪽이 먼저든 처음 것만 알리고 모두 멈춘다', async () => {
    const orders = [
      ['full', 'first', 'second'],
      ['first', 'full', 'second'],
      ['first', 'second', 'full'],
    ] as const;
    for (const [status, later] of [[401, 403], [403, 401]] as const) {
      for (const order of orders) {
        const s = await stage();
        await zoomIn(s);
        const held = { full: heldAnswer(), first: heldAnswer(), second: heldAnswer() };
        s.server.fullAnswers.push(held.full.answer);
        s.server.sectionAnswers.push(held.first.answer, held.second.answer);
        await s.liveTo(30_000);
        await resync(s, 0, 1);
        expect(s.full()).toEqual([0, 30_000]);
        for (const [i, which] of order.entries()) {
          held[which].release(refused(i === 0 ? status : later));
          await s.t.flush();
        }
        await expectStopped(s, status, `${status} ${order.join(' → ')}`);
      }
    }
  });

  it('[FE-T11] SR-10 ④ 전체가 401·403을 받은 때 다시 물으려고 기다리던 구역과 가던 중인 구역은, 뒤에 어떤 답이 와도 다시 청하지 않는다', async () => {
    for (const status of [401, 403]) {
      for (const [late, to] of [['503', busy], ['성공', ok]] as const) {
        const s = await stage();
        await zoomIn(s);
        await s.liveTo(29_500);
        // 구역 0은 503을 받아 다시 묻기를 기다리고, 구역 1은 가는 중에 한 번 더 청해 달라는 말을 들었다
        const flying = heldAnswer();
        s.server.sectionAnswers.push(busy, flying.answer);
        await resync(s, 0, 1);
        await resync(s, 1);
        s.server.fullAnswers.push(refused(status));
        await s.liveTo(30_000);
        expect(s.full()).toEqual([0, 30_000]);
        flying.release(to);
        await s.t.flush();
        await expectStopped(s, status, `${status} 뒤늦은 ${late}`);
      }
    }
  });

  it('[FE-T11] SR-10 ⑤ 다시 init하면 전체와 구역 스냅샷이 모두 살아나고, 앞 세션에서 가던 요청이 뒤늦게 401·403을 받아도 새 세션은 멈추지 않는다', async () => {
    for (const status of [401, 403]) {
      for (const [where, deny] of [...sectionFirst, ...fullFirst]) {
        const name = `${status} ${where}`;
        const s = await stage();
        await deny(s, status);
        const before = s.server.requests.length;
        await s.ready();
        const from = s.now();
        const zero = s.server.requests[before]!.at;
        const asked = () => s.server.requests.slice(before).map((r) => [r.section, r.at - zero]);
        expect(asked(), name).toEqual([[null, 0]]);
        await resync(s, 3);
        expect(asked(), name).toEqual([[null, 0], [3, 0]]);
        await s.liveTo(from + 5_000);
        await zoomIn(s);
        await s.liveTo(from + 35_000);
        expect(asked(), name).toEqual([[null, 0], [3, 0], [null, 5_000], [0, 6_000], [null, 35_000]]);
        expect(s.errors(), name).toHaveLength(1);
      }

      // 구역이 먼저 받아 멈춘 때 전체와 다른 구역이 가는 중이었다
      const s = await stage();
      await zoomIn(s);
      const held = { full: heldAnswer(), section: heldAnswer() };
      s.server.fullAnswers.push(held.full.answer);
      s.server.sectionAnswers.push(refused(status), held.section.answer);
      await s.liveTo(30_000);
      await resync(s, 0, 1);
      expect(s.errors()).toHaveLength(1);
      await s.ready();
      held.full.release(refused(status));
      held.section.release(refused(status));
      await s.t.flush();
      expect(s.full()).toEqual([0, 30_000, 30_000]);
      await s.liveTo(35_000);
      expect(s.full()).toEqual([0, 30_000, 30_000, 35_000]);
      const sections = s.sectionRequests().length;
      await resync(s, 1);
      expect(s.sectionRequests().slice(sections)).toEqual([1]);
      expect(s.errors()).toHaveLength(1);
    }
  });
});
