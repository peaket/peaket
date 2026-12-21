// F-07-12-todo 이상 표시 대상 회차 읽기(partnerTodoEventIds)의 저장소 계약 경우(계획 docs/review/plans/F-07-12-todo.md §2 AC-10, §5).
// 메모리(test/partner-todo.http.test.ts AC-10 ①④)와 Drizzle(test-int/partner-todo-event-ids.int.test.ts AC-10 ⑤)이 같은 경우를 돈다(짝 가짜의 행동 짝, 시험 리뷰 RV-01).
// 결정 ADR-0506 결정 2: 대상은 그 테넌트의 앞으로 있을 회차·지금 공연 중 회차·'끝난 지' 30일 [가정] 안 회차다.
// 시작 시각이 아니라 끝 시각으로 고른다는 것을 가르려고, 시작은 30일 창 밖이고 끝은 창 안인 회차를 둘 둔다.
// 시험 담당이 구현 전에 썼다(ADR-0372). 저장소 메서드 partnerTodoEventIds는 아직 없다.

/** 계약이 쓰는 지금 시각 */
export const TODO_NOW_MS = Date.parse('2026-12-21T03:00:00.000Z');
const DAY = 86_400_000;
const HOUR = 3_600_000;

export interface EventWindowCase {
  /** 사람이 읽는 이름(실패 메시지용) */
  name: string;
  /** 지금 기준 시작·끝 시각(ms) */
  startOffsetMs: number;
  endOffsetMs: number;
  /** 대상 회차 목록에 들어야 하나 */
  target: boolean;
}

/** 한 테넌트의 회차들. 메모리·Drizzle 모두 이 목록을 그 테넌트 공연 하나에 심는다 */
export const EVENT_WINDOW_CASES: readonly EventWindowCase[] = [
  { name: '앞으로 있을 회차(10일 뒤)', startOffsetMs: 10 * DAY, endOffsetMs: 10 * DAY + 2 * HOUR, target: true },
  { name: '지금 공연 중(1시간 전 시작·1시간 뒤 끝)', startOffsetMs: -HOUR, endOffsetMs: HOUR, target: true },
  { name: '지금 공연 중, 시작은 40일 전(긴 공연·시작 기준이면 빠진다)', startOffsetMs: -40 * DAY, endOffsetMs: DAY, target: true },
  { name: '31일 전 시작·29일 전 끝(끝 기준이면 들고 시작 기준이면 빠진다)', startOffsetMs: -31 * DAY, endOffsetMs: -29 * DAY, target: true },
  { name: '끝난 지 29일', startOffsetMs: -29 * DAY - 2 * HOUR, endOffsetMs: -29 * DAY, target: true },
  { name: '끝난 지 31일', startOffsetMs: -31 * DAY - 2 * HOUR, endOffsetMs: -31 * DAY, target: false },
  { name: '끝난 지 40일', startOffsetMs: -40 * DAY - HOUR, endOffsetMs: -40 * DAY, target: false },
];
