// 관제 실시간 표가 유보석 수를 purchase-svc에서 읽는 어댑터(ADR-0713 결정 6). 받는 쪽은 services/purchase-svc/test/reserved-seats-http.test.ts RS-T20 ③이 본다.
import type { ExternalHttpClient } from '@peaket/platform';
import { expect, test } from 'vitest';
import { HttpReservedSeats } from '../src/modules/realtime-table/index.js';

const E = '0194f041-0000-7000-8000-0000000000e1';
const RESERVED = [{ sectionId: 'S1', tierId: 'R', seats: 2 }];

function answering(status: number, body: unknown) {
  const calls: unknown[] = [];
  const client: Pick<ExternalHttpClient, 'request'> = {
    request: async (r) => {
      calls.push(r);
      return new Response(JSON.stringify(body), { status });
    },
  };
  return { calls, seats: new HttpReservedSeats(client, 'token') };
}

test('C-T20 ⑯ 그 회차의 구역·등급별 유보석을 읽는다. 내부 토큰을 싣고 1초에 끊는다', async () => {
  const { calls, seats } = answering(200, { items: [{ eventId: E, totalSeats: 100, soldSeats: 1, reserved: RESERVED }] });
  expect(await seats.reserved(E)).toEqual(RESERVED);
  expect(calls).toEqual([{ method: 'GET', path: '/internal/v1/seat-usage', query: { eventIds: E }, headers: { 'x-peaket-internal-token': 'token' }, timeoutCapMs: 1_000 }]);
});

test.each([
  ['5xx', 503, {}],
  ['그 회차가 없는 답', 200, { items: [] }],
  ['모양이 틀린 답', 200, { items: [{ eventId: E, reserved: [{ sectionId: 'S1', seats: '2' }] }] }],
])('C-T20 ⑰ %s은 유보석 0으로 읽지 않고 던진다', async (_name, status, body) => {
  await expect(answering(status, body).seats.reserved(E)).rejects.toThrow();
});
