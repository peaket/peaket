// 공연 개요의 판매율을 purchase-svc의 좌석 쓰임에서 계산하는 어댑터(ADR-0713 결정 6). 받는 쪽은 services/purchase-svc/test/reserved-seats-http.test.ts RS-T20 ③이 본다.
import { type ExternalHttpClient, fakeClock } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { expect, test } from 'vitest';
import { HttpSoldPercents } from '../src/modules/catalog/index.js';

const [A, B, C] = [randomUUID(), randomUUID(), randomUUID()] as [string, string, string];
const usage = (eventId: string, totalSeats: number, soldSeats: number, ...reserved: number[]) => ({ eventId, totalSeats, soldSeats, reserved: reserved.map((seats) => ({ sectionId: 'S1', tierId: 'R', seats })) });

function stage(answer: () => Response) {
  const clock = fakeClock({ now: Date.parse('2026-12-31T00:00:00.000Z') });
  const asked: string[] = [];
  const client: Pick<ExternalHttpClient, 'request'> = {
    request: async (r) => {
      asked.push(String(r.query?.eventIds));
      return answer();
    },
  };
  return { clock, asked, percents: new HttpSoldPercents(client, clock, 'token') };
}

test('F-07-12 SCR-063 판매율은 유보석을 뺀 좌석으로 나누고 내림한다. 팔 수 있는 좌석이 없으면 없다', async () => {
  const items = [usage(A, 1_000, 699, 200, 100), usage(B, 1_000, 700, 300), usage(C, 10, 0, 10)];
  const { percents, asked } = stage(() => new Response(JSON.stringify({ items })));
  expect([...(await percents.of([A, B, C]))]).toEqual([[A, 99], [B, 100]]);
  expect(asked).toEqual([[A, B, C].join(',')]);
});

test('F-07-12 SCR-063 1분 안에는 읽은 값을 쓰고, 지나면 다시 읽는다. 50회차마다 나눠 묻는다', async () => {
  const { percents, asked, clock } = stage(() => new Response(JSON.stringify({ items: [usage(A, 100, 30)] })));
  await percents.of([A]);
  clock.advance(59_999);
  await percents.of([A]);
  expect(asked).toHaveLength(1);
  clock.advance(1);
  await percents.of([A]);
  expect(asked).toHaveLength(2);
  await percents.of(Array.from({ length: 51 }, () => randomUUID()));
  expect(asked.slice(2).map((ids) => ids.split(',').length)).toEqual([50, 1]);
});

test('F-07-12 SCR-063 purchase-svc가 답하지 않으면 판매율이 없을 뿐 던지지 않는다', async () => {
  expect((await stage(() => new Response('{}', { status: 503 })).percents.of([A])).size).toBe(0);
  expect((await stage(() => new Response('{"items":[{}]}')).percents.of([A])).size).toBe(0);
});
