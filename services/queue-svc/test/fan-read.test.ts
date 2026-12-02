// F-06-5 queue 대기 참여 이력의 메모리 구현·커서 검사. 실제 개인정보가 아닌 가짜 계정만 쓴다.
import { describe, expect, test } from 'vitest';
import { decodeFanQueueCursor, encodeFanQueueCursor, MemoryFanQueueHistory } from '../src/modules/fan-read/index.js';

const A = '0194f065-0000-7000-8000-0000000000a1';
const B = '0194f065-0000-7000-8000-0000000000b1';

describe('F-06-5 queue 대기 참여 이력', () => {
  test('진입·끝남을 남기고 계정 묶음의 이력을 최신순으로 준다', async () => {
    const h = new MemoryFanQueueHistory();
    await h.record({ accountId: A, eventId: 'event-1', status: 'WAITING', atMs: 1_000 });
    await h.record({ accountId: B, eventId: 'event-2', status: 'LOBBY', atMs: 2_000 });
    await h.finish({ accountId: A, eventId: 'event-1', status: 'ADMITTED', atMs: 3_000 });
    const page = await h.list([A, B], { after: null, limit: 10 });
    expect(page.items.map((e) => e.eventId)).toEqual(['event-2', 'event-1']);
    expect(page.items.find((e) => e.eventId === 'event-1')).toMatchObject({ status: 'ADMITTED', endedAtMs: 3_000 });
  });

  test('같은 회차에 끝나지 않은 참여가 있으면 처음 시각을 지키고, 커서는 그대로 왕복한다', async () => {
    const h = new MemoryFanQueueHistory();
    await h.record({ accountId: A, eventId: 'event-1', status: 'WAITING', atMs: 1_000 });
    await h.record({ accountId: A, eventId: 'event-1', status: 'WAITING', atMs: 2_000 });
    await h.record({ accountId: A, eventId: 'event-2', status: 'LOBBY', atMs: 500 });
    const page = await h.list([A], { after: null, limit: 1 });
    expect(page.items[0]?.enteredAtMs).toBe(1_000);
    expect(page.nextCursor).not.toBeNull();
    const key = decodeFanQueueCursor(page.nextCursor ?? undefined);
    expect(key).not.toBeUndefined();
    expect(decodeFanQueueCursor(encodeFanQueueCursor(key!))).toBe(key);
  });
});
