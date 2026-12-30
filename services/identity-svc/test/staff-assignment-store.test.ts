// 메모리 배정 저장소가 PostgreSQL과 같은 계약을 지키는지(I-T99~I-T101)와, 회차 시각을 읽지 못할 때의 동작(I-T100 ②).
import { randomUUID } from 'node:crypto';
import { expect, test } from 'vitest';
import { MemoryStaffAssignmentStore } from '../src/modules/session/adapters/memory-staff-assignment-store.js';
import { FOLLOW_EVENT_SCHEDULE_BATCH, FollowEventSchedule } from '../src/modules/session/application/follow-event-schedule.js';
import { staffAssignmentStoreContract } from './staff-assignment-store-contract.js';

const store = new MemoryStaffAssignmentStore();
staffAssignmentStoreContract('메모리', () => ({
  store,
  addAccount: async (accountId, email) => void store.accounts.set(accountId, { email, verified: true, status: 'ACTIVE' }),
}));

test('I-T100 ② 시각을 읽지 못한 회차는 그대로 두고 나머지를 옮긴다. 회차가 한 번에 묻는 수보다 많으면 다음 차례가 이어서 본다', async () => {
  const s = new MemoryStaffAssignmentStore();
  const eventIds = Array.from({ length: FOLLOW_EVENT_SCHEDULE_BATCH + 1 }, () => randomUUID()).sort();
  for (const eventId of eventIds) s.assignments.set(eventId, { id: eventId, accountId: randomUUID(), status: 'ASSIGNED', eventId, validFromMs: 1, validUntilMs: 2 });
  const asked: string[] = [];
  const follow = new FollowEventSchedule(s, {
    find: async (eventId) => {
      asked.push(eventId);
      if (eventId === eventIds[0]) throw new Error('core-svc 503');
      return { promoterId: 'p', startsAtMs: 1_800_000_000_000, endsAtMs: 1_800_007_200_000 };
    },
  });
  expect(await follow.run()).toEqual({ moved: FOLLOW_EVENT_SCHEDULE_BATCH - 1, failed: 1 });
  expect(await follow.run()).toEqual({ moved: 1, failed: 0 });
  expect(asked).toEqual(eventIds);
  expect(s.assignments.get(eventIds[0]!)).toMatchObject({ validFromMs: 1, validUntilMs: 2 });
});
