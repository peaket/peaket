// 승인된 좌석맵을 core-svc에서 읽는 출처와, 파는 중에 달라진 판을 물리치는 규칙(LCH-080, ADR-0610 결정 1·6·9).
// core-svc는 회차마다 정한 답을 주는 fetch 대역이다. 실제 core-svc와 이은 확인은 core-svc test-int/seat-layout-chain이 한다.
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createExternalHttpClient, Deadline, fakeClock, runInRequestContext, systemClock } from '@peaket/platform';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { CoreSeatMapSource, LayoutSeatMap, seatMapSourceFromEnv } from '../src/modules/inventory/index.js';

const OPEN = Date.parse('2026-12-10T11:00:00.000Z');
const EVENT = '0190f3a1-7c2e-7a00-8000-00000000e001';

const seats = (n: number, over: Record<number, Record<string, unknown>> = {}) => Array.from({ length: n }, (_, i) => ({ seatId: `S${i}`, index: i, row: '1', number: i + 1, x: i * 50, y: 100, ...over[i] }));
const doc = (version: number, o: { seats?: unknown[]; price?: number; opensAt?: string | undefined; focus?: { x: number; y: number } } = {}) => {
  const list = o.seats ?? seats(4);
  return {
    perAccountLimit: 4,
    saleEndsAt: '2027-01-10T10:00:00.000Z',
    ...('opensAt' in o ? (o.opensAt ? { saleOpensAt: o.opensAt } : {}) : { saleOpensAt: new Date(OPEN).toISOString() }),
    tierPrices: { R: o.price ?? 150_000 },
    layout: { layoutVersion: version, autoAssignFocus: o.focus ?? { x: 0, y: 0 }, sections: [{ sectionId: 'A', tierId: 'R', seatIndexRange: { from: 0, to: list.length - 1 }, seats: list }] },
  };
};

/** core-svc 대역. 문서를 바꾸면 판 표시도 바뀐다 */
function core() {
  const state = { doc: undefined as ReturnType<typeof doc> | undefined, rev: 1, down: false, delayMs: 0, requests: [] as { path: string; token: string | null }[] };
  const client = createExternalHttpClient({
    provider: 'core-svc',
    baseUrl: 'http://core.test',
    timeoutCapMs: 10_000,
    fetch: async (input, init) => {
      const path = new URL(String(input)).pathname;
      state.requests.push({ path, token: new Headers(init?.headers).get('x-peaket-internal-token') });
      if (state.delayMs > 0) await new Promise((r) => setTimeout(r, state.delayMs));
      init?.signal?.throwIfAborted();
      if (state.down) return new Response(null, { status: 503 });
      if (!state.doc) return new Response(null, { status: 404 });
      return Response.json(path.endsWith('/version') ? { layoutVersion: state.doc.layout.layoutVersion, rev: state.rev } : state.doc);
    },
  });
  return { state, source: new CoreSeatMapSource({ client, internalToken: 'token-1' }) };
}

function world(now = OPEN - 60_000) {
  const c = core();
  const clock = fakeClock({ now });
  const warns: Record<string, unknown>[] = [];
  const map = new LayoutSeatMap({ source: c.source, clock, logger: { warn: (o) => warns.push(o as Record<string, unknown>) } });
  /** 다음 판을 올리고 다시 읽은 뒤의 판 번호 */
  const publish = async (next: ReturnType<typeof doc>) => {
    c.state.doc = next;
    c.state.rev += 1;
    await map.refresh();
    return (await map.version(EVENT))?.layoutVersion;
  };
  return { ...c, clock, warns, map, publish };
}

describe('CoreSeatMapSource + LayoutSeatMap', () => {
  test('LCH-080 승인된 판을 토큰과 함께 읽고, 판 표시가 같으면 문서를 다시 받지 않는다', async () => {
    const w = world();
    w.state.doc = doc(1);
    expect(await w.map.version(EVENT)).toEqual({ layoutVersion: 1, sectionCount: 1 });
    await w.map.refresh();
    const base = `/internal/v1/events/${EVENT}/seat-layout`;
    expect(w.state.requests).toEqual([`${base}/version`, base, `${base}/version`].map((path) => ({ path, token: 'token-1' })));
  });

  test('LCH-080 읽지 못하거나 판이 사라져도 이전 판을 두고, 처음부터 없으면 판이 없다', async () => {
    const w = world();
    expect(await w.map.config(EVENT)).toBeUndefined();
    expect(await w.map.reload(EVENT)).toBe('missing');
    w.state.down = true;
    expect(await w.map.reload(EVENT)).toBe('failed');
    w.state.down = false;
    w.state.doc = doc(3);
    expect(await w.map.reload(EVENT)).toBe('ok');
    w.state.down = true;
    expect(await w.map.reload(EVENT)).toBe('failed');
    w.state.down = false;
    w.state.doc = undefined;
    await w.map.refresh();
    expect((await w.map.version(EVENT))?.layoutVersion).toBe(3);
  });

  test('LCH-080 오픈 전에는 좌석이 바뀐 새 판을 받고, 낮은 판은 받지 않는다', async () => {
    const w = world();
    w.state.doc = doc(2);
    await w.map.config(EVENT);
    expect(await w.publish(doc(1))).toBe(2);
    expect(await w.publish(doc(3, { seats: seats(9) }))).toBe(3);
    expect((await w.map.config(EVENT))?.seatCount).toBe(9);
  });

  test('LCH-080 오픈이 지나면 좌석·색인·가격·배정 차례가 달라진 판을 받지 않고 보안 경고를 남긴다. 판매 제외만 바뀐 판은 받는다 [ASVS v5.0.0-15.4.2] [ASVS v5.0.0-16.3.3]', async () => {
    const swapped = seats(4);
    [swapped[0]!.seatId, swapped[1]!.seatId] = [swapped[1]!.seatId, swapped[0]!.seatId];
    const changed = { 좌석수: doc(2, { seats: seats(5) }), 색인: doc(2, { seats: swapped }), 가격: doc(2, { price: 90_000 }), 배정차례: doc(2, { focus: { x: 150, y: 0 } }), 등급: doc(2, { seats: seats(4, { 0: { tierId: 'S' } }) }) };
    for (const [name, next] of Object.entries(changed)) {
      const w = world(OPEN);
      w.state.doc = doc(1);
      await w.map.config(EVENT);
      expect(await w.publish(next), name).toBe(1);
      expect(w.warns, name).toContainEqual({ kind: 'security', event: 'seatmap_locked_change_refused', eventId: EVENT, from: 1, to: 2 });
      expect(await w.map.reload(EVENT), name).toBe('failed');
    }
    const w = world(OPEN);
    w.state.doc = doc(1);
    await w.map.config(EVENT);
    expect(await w.publish(doc(2, { seats: seats(4, { 0: { unavailable: true, gateZone: 'G2' } }) }))).toBe(2);
    expect((await w.map.resolve(EVENT, ['S0', 'S1'])).map((s) => s?.seatId)).toEqual([undefined, 'S1']);
  });

  test('LCH-080 팔린 좌석이 오픈 뒤 판매 제외로 바뀌어도 환불·발권 쪽 좌석맵은 그 좌석을 찾고, 새 홀드 쪽은 찾지 않는다', async () => {
    const w = world(OPEN);
    w.state.doc = doc(1);
    await w.map.config(EVENT);
    await w.publish(doc(2, { seats: seats(4, { 0: { unavailable: true, gateZone: 'G2' } }) }));
    expect(await w.map.resolve(EVENT, ['S0'])).toEqual([undefined]);
    const sold = w.map.forSold();
    expect(await sold.resolve(EVENT, ['S0', 'S1', '없는좌석'])).toEqual([expect.objectContaining({ seatId: 'S0', index: 0, gateZone: 'G2' }), expect.objectContaining({ seatId: 'S1' }), undefined]);
    expect(await sold.config(EVENT)).toEqual(await w.map.config(EVENT));
  });

  test('LCH-080 오픈 시각이 없는 판 파일은 지금처럼 어떤 판으로든 바뀐다', async () => {
    const w = world(OPEN);
    w.state.doc = doc(2, { opensAt: undefined });
    await w.map.config(EVENT);
    expect(await w.publish(doc(1, { opensAt: undefined, seats: seats(7) }))).toBe(1);
  });

  test('LCH-080 오픈 시각의 모양이 틀리면 판을 받지 않는다', async () => {
    const w = world();
    w.state.doc = doc(1, { opensAt: '내일' });
    expect(await w.map.config(EVENT)).toBeUndefined();
    expect(w.warns.at(-1)).toMatchObject({ code: 'BAD_SALE_OPEN' });
  });

  test('LCH-080 요청의 남은 시간이 먼저 끝나면 그 요청만 판 없이 답하고, 읽기는 끝까지 돌아 다음 요청이 쓴다', async () => {
    const w = world();
    w.state.doc = doc(1);
    w.state.delayMs = 60;
    const inRequest = <T>(ms: number, fn: () => Promise<T>) =>
      runInRequestContext({ traceId: 't', deadline: Deadline.after(ms, systemClock), route: 'r', method: 'GET', log: { dependency: () => undefined } as never }, fn);
    expect(await inRequest(30, () => w.map.version(EVENT))).toBeUndefined();
    expect(await inRequest(1_000, () => w.map.version(EVENT))).toMatchObject({ layoutVersion: 1 });
    expect(w.state.requests.filter((r) => r.path.endsWith('/seat-layout'))).toHaveLength(1);
  });
});

describe('seatMapSourceFromEnv', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'peaket-seatmap-'));
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  test('LCH-080 local·ci·demo 밖에서는 판 파일 폴더가 있으면 시작하지 않는다 [ASVS v5.0.0-13.2.4]', () => {
    const both = { PEAKET_SEATMAP_DIR: dir, PEAKET_CORE_HTTP_URL: 'http://core.test' };
    for (const env of ['prod', 'staging', undefined]) {
      expect(() => seatMapSourceFromEnv({ ...both, PEAKET_ENV: env }, systemClock), String(env)).toThrow('PEAKET_SEATMAP_DIR');
      expect(seatMapSourceFromEnv({ PEAKET_CORE_HTTP_URL: both.PEAKET_CORE_HTTP_URL, PEAKET_ENV: env }, systemClock).files).toBeUndefined();
    }
    for (const env of ['local', 'ci', 'demo']) expect(seatMapSourceFromEnv({ ...both, PEAKET_ENV: env }, systemClock).files, env).toBeDefined();
    expect(() => seatMapSourceFromEnv({ PEAKET_ENV: 'local' }, systemClock)).toThrow('출처가 없다');
  });

  test('LCH-080 폴더에 그 회차의 파일이 있으면 서버에 묻지 않고 파일을 쓴다', async () => {
    await writeFile(join(dir, `${EVENT}.json`), JSON.stringify(doc(7, { opensAt: undefined })));
    // 주소는 닿지 않는 곳이다. 서버에 물었다면 던진다
    const { source } = seatMapSourceFromEnv({ PEAKET_ENV: 'local', PEAKET_SEATMAP_DIR: dir, PEAKET_CORE_HTTP_URL: 'http://127.0.0.1:1' }, systemClock);
    expect(await source.stamp!(EVENT)).toMatch(/^file:/);
    expect(await source.load(EVENT)).toMatchObject({ layout: { layoutVersion: 7 } });
    await expect(source.load(EVENT.replace('e001', 'e002'))).rejects.toThrow();
  });
});
