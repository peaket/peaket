// 실제 Valkey의 자동 배정 Lua로, 매진 뒤의 요청이 이미 본 후보를 되풀이해 묻지 않고 겹친 요청도 자리를 빠짐없이 나눠 갖는지 본다
// (S-T19, docs/features/seat-hold.md §3 'Lua가 샤드를 오래 막지 않게'). 규칙의 자세한 사례는 test/auto-next-loop.test.ts에 있다.
import 'reflect-metadata';
import { createHotRedis, fakeClock, type HotRedis } from '@peaket/platform';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { RedisSeatStore, seatKeys } from '../src/modules/inventory/index.js';
import { autoNextWorld, type AutoNextWorld, expectManual, expectPages, ONE, type Page, seatId } from '../test/auto-next-world.js';
import { patient } from './patient-redis.js';
import { startValkey, type ValkeyContainer } from './valkey.js';

let valkey: ValkeyContainer | undefined;
let redis: HotRedis;

beforeAll(async () => {
  valkey = await startValkey();
  redis = patient(await createHotRedis({ url: valkey.url }));
});

afterAll(async () => {
  await redis?.close();
  valkey?.stop();
});

const world = (o: Parameters<typeof autoNextWorld>[2]) => autoNextWorld(new RedisSeatStore(redis), fakeClock({ now: Date.now(), monotonic: 0 }), o);

/** 색인 0부터 seats개 가운데 free만 비우고 공유 커서를 둔다(비트맵과 auto_cur에 바로 쓴다) */
async function fill(w: AutoNextWorld, seats: number, cursor: number, free?: number): Promise<void> {
  const bits = seatKeys.bitmap(w.eventId);
  for (let i = 0; i < seats; i++) if (i !== free) await redis.command(['SETBIT', bits, String(i), '1'], { key: bits });
  const cur = seatKeys.autoCur(w.eventId);
  if (cursor > 0) await redis.command(['HSET', cur, w.cursorField, String(cursor)], { key: cur });
}

/** [잡힌 좌석 수, 공유 커서] */
async function sold(w: AutoNextWorld): Promise<[number, number]> {
  const bits = seatKeys.bitmap(w.eventId);
  return [Number(await redis.command(['BITCOUNT', bits], { key: bits })), await new RedisSeatStore(redis).autoCursor(w.eventId, w.cursorField)];
}

describe('자동 배정의 이어 찾기 끝내기(실제 Valkey) [S-T19]', () => {
  test.each<{ no: string; seats: number; auto: number; pages: Page[] }>([
    { no: '①', seats: 20, auto: 20, pages: [[0, 20]] },
    { no: '②', seats: 40, auto: 40, pages: [[0, 32]] },
    { no: '③', seats: 20, auto: 10, pages: [[10, 10], [0, 20]] },
  ])('S-T19 AN-07 $no 매진(좌석 수 $seats, 그 가운데 자동 배정 $auto, 나머지는 직접 선택, 물을 쪽 $pages) 뒤의 요청은 이미 본 후보를 다시 묻지 않고 409이며 좌석과 커서는 그대로다', async ({ seats, auto, pages }) => {
    const w = await world({ seats });
    for (let i = 0; i < auto; i++) await w.other();
    for (let i = auto; i < seats; i++) await w.pick(seatId('R', i));
    expect(await sold(w)).toEqual([seats, auto]);

    await expectManual(w.ask());

    expectPages(w, pages);
    expect(await sold(w)).toEqual([seats, auto]);
  });

  test('S-T19 AN-07 ④ 처음으로 돌아온 뒤 일부만 본 쪽의 빈자리(40석, 커서 20, 빈자리 5)를 잡는다', async () => {
    const w = await world({ seats: 40 });
    await fill(w, 40, 20, 5);
    expect((await w.ask()).seatIds).toEqual([seatId('R', 5)]);
    expectPages(w, [[20, 20], [0, 32]]);
  });

  test('S-T19 AN-07 ⑤ 1순위 40석이 모두 차면 이어 물어 2순위 등급의 첫 자리를 잡는다', async () => {
    const w = await world({ seats: 40, second: 10, auto: { ...ONE, secondTierId: 'S' } });
    await fill(w, 40, 0);
    expect(await w.ask()).toMatchObject({ seatIds: [seatId('S', 0)], assignResult: 'SECOND' });
    expectPages(w, [[0, 32], [32, 18]]);
  });

  test.each([
    { no: '①', cursor: 0 },
    { no: '②', cursor: 20 },
  ])('S-T19 AN-08 $no 40석(커서 $cursor)에 40건이 겹치면 모두 서로 다른 자리를 잡고, 잡힌 좌석은 40개다', async ({ cursor }) => {
    const w = await world({ seats: 40 });
    await fill(w, 0, cursor);
    const results = await Promise.all(Array.from({ length: 40 }, () => w.ask()));
    expect(results.flatMap((r) => r.seatIds).sort()).toEqual(Array.from({ length: 40 }, (_, i) => seatId('R', i)));
    expect(await sold(w)).toEqual([40, 40]);
  });
});
