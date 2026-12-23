// 회차의 입장 시작을 판정에 쓰는 규칙(ADR-0541, ADR-0051 결정 10). 값은 회차마다 한 줄인 event_entry_time에 둔다.
// 입장 시작을 모를 때는 판정마다 닫힌 쪽이 달라 두 함수로 나눈다.

/** 회차 시각(epoch ms). 모르는 칸은 비운다 */
export interface EventTimes {
  readonly eventStartsAtMs?: number;
  readonly entryOpensAtMs?: number;
}

/** 입장 시작은 공연 시작 24시간 전보다 이를 수 없다(회차 등록 규칙, core-svc checkEventDraft) */
export const ENTRY_OPENS_EARLIEST_MS = 24 * 60 * 60 * 1000;

/**
 * 소유권을 옮기는 일(양도·돌려주기·회수·계정 병합)을 막기 시작하는 때.
 * 입장 시작을 모르면 가장 이를 수 있는 때, 공연 시작도 모르면 늘 막는다.
 */
export function ownershipFreezeAtMs(t: EventTimes): number {
  if (t.entryOpensAtMs !== undefined) return t.entryOpensAtMs;
  return t.eventStartsAtMs === undefined ? Number.NEGATIVE_INFINITY : t.eventStartsAtMs - ENTRY_OPENS_EARLIEST_MS;
}

/**
 * 입장용 키 교체·부스 재발급·부정 예매 잠금 풀기가 보는 입장 시작. 모르면 공연 시작으로 물러난다:
 * 이르게 잡으면 정상 관객이 월렛에서도 부스에서도 키를 바꾸지 못하고, 잠금은 제때보다 먼저 풀린다.
 */
export function entryStartAtMs(t: EventTimes): number | undefined {
  return t.entryOpensAtMs ?? t.eventStartsAtMs;
}

/** 입장 시작(entryStartAtMs)이 지났는가. 시각을 모르면 아니다 */
export function entryStarted(t: EventTimes, nowMs: number): boolean {
  const at = entryStartAtMs(t);
  return at !== undefined && nowMs >= at;
}

/** 저장된 회차 시각과, 연기를 core-svc 사본이 아직 따라오지 못했다는 표시 */
export interface StoredEventTimes extends EventTimes {
  readonly postponed: boolean;
}

/**
 * core-svc가 알려 준 시각으로 저장된 시각을 고친다. 연기 직후에는 core 사본이 아직 옛 시작일 수 있어 입장 간격만 옮겨 쓰고,
 * 사본의 시작이 바뀐 시작과 같아지면 표시를 풀어 그 뒤로는 사본을 그대로 따른다.
 */
export function refreshedTimes(stored: StoredEventTimes, core: EventTimes): StoredEventTimes {
  if (!stored.postponed || stored.eventStartsAtMs === undefined || core.eventStartsAtMs === stored.eventStartsAtMs) {
    const starts = core.eventStartsAtMs ?? stored.eventStartsAtMs;
    return {
      ...(starts === undefined ? {} : { eventStartsAtMs: starts }),
      ...(core.entryOpensAtMs === undefined ? {} : { entryOpensAtMs: core.entryOpensAtMs }),
      postponed: false,
    };
  }
  if (core.eventStartsAtMs === undefined || core.entryOpensAtMs === undefined) return { eventStartsAtMs: stored.eventStartsAtMs, postponed: true };
  return { eventStartsAtMs: stored.eventStartsAtMs, entryOpensAtMs: stored.eventStartsAtMs - (core.eventStartsAtMs - core.entryOpensAtMs), postponed: true };
}
