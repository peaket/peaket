// 연기하거나 입장·종료 시각을 바꾼 회차의 스태프 유효 시간을 따라 옮긴다(ADR-0686 결정 1, offline-gate §6.1).
// 회차 시각의 주인은 core-svc다. 알림을 받지 않고 살아 있는 배정이 있는 회차만 돌아가며 묻는다: 놓친 알림이 없고, 여러 파드가 함께 돌아도 같은 값을 쓴다.
import { type CoreEventOwners, type StaffAssignmentStore, staffHoursOf } from '../domain/staff.js';

/** 묻는 간격 1분 [가정]과 한 번에 묻는 회차 수 [가정] */
export const FOLLOW_EVENT_SCHEDULE_EVERY_MS = 60_000;
export const FOLLOW_EVENT_SCHEDULE_BATCH = 50;

export class FollowEventSchedule {
  /** 앞 차례가 본 마지막 회차. 상한을 꽉 채웠을 때만 이어서 보고, 끝에 닿았으면 처음부터 본다 */
  #afterEventId: string | undefined;

  constructor(
    private readonly store: Pick<StaffAssignmentStore, 'eventsWithLiveAssignments' | 'moveStaffHours'>,
    private readonly events: CoreEventOwners,
  ) {}

  /** 옮긴 배정 수와 시각을 읽지 못한 회차 수. 읽지 못한 회차는 지금 시간을 두고 다음 차례에 다시 묻는다 */
  async run(): Promise<{ moved: number; failed: number }> {
    const eventIds = await this.store.eventsWithLiveAssignments({
      ...(this.#afterEventId === undefined ? {} : { afterEventId: this.#afterEventId }),
      limit: FOLLOW_EVENT_SCHEDULE_BATCH,
    });
    this.#afterEventId = eventIds.length === FOLLOW_EVENT_SCHEDULE_BATCH ? eventIds.at(-1) : undefined;
    let moved = 0;
    let failed = 0;
    for (const eventId of eventIds) {
      try {
        const event = await this.events.find(eventId);
        const hours = event && staffHoursOf(event);
        if (hours) moved += await this.store.moveStaffHours({ eventId, ...hours });
      } catch {
        failed += 1;
      }
    }
    return { moved, failed };
  }
}
