// F-07-4 ops 판매 중지·재개 승인 대기 조회의 500건 배치 상한 시험.
// ops 내부 경로는 한 번에 500개 eventId까지만 받으므로 501개 이상을 나눠 보내고 결과를 합친다.
import { describe, expect, test } from 'vitest';
import { HttpOpsSaleSuspensions } from '../src/modules/catalog/adapters/http-ops-sale-suspensions.js';

const id = (n: number) => `01950000-0000-7000-8000-${String(n).padStart(12, '0')}`;

describe('F-07-4 판매 중지·재개 승인 대기 조회 배치', () => {
  test('501개는 500개와 1개로 나눠 보내고 응답을 합친다', async () => {
    const bodies: string[][] = [];
    const client = {
      async request(input: { body?: string }) {
        const body = JSON.parse(input.body ?? '{}') as { eventIds: string[] };
        bodies.push(body.eventIds);
        return new Response(JSON.stringify({ pendingEventIds: body.eventIds.slice(0, 1) }), { status: 200 });
      },
    };
    const lookup = new HttpOpsSaleSuspensions(client as never, 'token');
    const events = Array.from({ length: 501 }, (_, i) => id(i));
    const pending = await lookup.pending(events);
    expect(bodies.map((b) => b.length)).toEqual([500, 1]);
    expect(pending).toEqual([events[0], events[500]]);
  });

  test('ops가 400이면 던져 부르는 쪽이 false로 닫게 한다', async () => {
    const lookup = new HttpOpsSaleSuspensions({ request: async () => new Response('{}', { status: 400 }) } as never, 'token');
    await expect(lookup.pending([id(0)])).rejects.toThrow('400');
  });
});
