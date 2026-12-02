// F-07-4 payment 내부 결제사 지정 발행의 배치 상한 시험.
// payment 경로는 한 번에 200건까지만 받으므로 core가 201건 이상을 200건씩 나눠 보낸다.
import { describe, expect, test } from 'vitest';
import { HttpPgAssignmentPublisher } from '../src/modules/catalog/adapters/http-pg-assignment-publisher.js';

describe('F-07-4 결제사 지정 발행 배치', () => {
  test('201건은 200건과 1건으로 나눠 보내고, 실패 응답은 던진다', async () => {
    const bodies: { assignments: unknown[] }[] = [];
    const client = {
      async request(input: { body?: string }) {
        bodies.push(JSON.parse(input.body ?? '{}') as { assignments: unknown[] });
        return new Response('{"results":[]}', { status: 200 });
      },
    };
    const publisher = new HttpPgAssignmentPublisher(client as never, 'token');
    const items = Array.from({ length: 201 }, (_, i) => ({
      eventId: `01950000-0000-7000-8000-${String(i).padStart(12, '0')}`,
      primary: 'TOSS' as const,
      updatedAtMs: 1,
    }));
    await publisher.publish(items);
    expect(bodies.map((b) => b.assignments.length)).toEqual([200, 1]);

    const failing = new HttpPgAssignmentPublisher(
      { request: async () => new Response('{}', { status: 500 }) } as never,
      'token',
    );
    await expect(failing.publish(items.slice(0, 1))).rejects.toThrow('500');
  });
});
