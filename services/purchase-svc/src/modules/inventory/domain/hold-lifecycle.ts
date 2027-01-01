// 홀드 다시 읽기·해제·연장·좌석 바꾸기·주문 표시와 결제 정지 멈춤, 구매 세션의 홀드 좌석 목록의 값과 포트(docs/features/seat-hold.md §3·§5, docs/data.md §3, ADR-0254·0512, BUILD_ORDER HOT-070).
import type { SeatRef } from './hold.js';
import type { EventSeatConfig, SeatCallOptions } from './ports.js';

/** 1회 연장 3분(POL-012) */
export const HOLD_EXTENSION_MS = 3 * 60_000;
/** 목록에서 읽은 좌석으로 부른 Lua가 LIST_CHANGED일 때 목록부터 다시 읽어 부르는 횟수의 상한 3 [가정](처음 부른 것도 센다, ADR-0512 결정 3) */
export const LIST_CHANGED_MAX_TRIES = 3;
/** 닫은 목록에 끝 표시를 남기는 시간 60초(docs/data.md §3 s:{event:E}:holds:{jti}). 세션을 확인한 뒤 늦게 닿은 홀드를 막을 만큼 남긴다 */
export const CLOSED_LIST_KEEP_MS = 60_000;
/** 옮기기·되돌리기 Lua 한 번의 좌석 수 200 [가정](ADR-0086 결정 9) */
export const FREEZE_BATCH_SIZE = 200;
/** 한 틱에 옮기기·되돌리기를 부르는 묶음 수의 상한 20 [가정] */
export const FREEZE_MAX_BATCHES_PER_TICK = 20;
/** 정지 조회의 데드라인 500ms [가정](guidelines §5) */
export const PAUSE_READ_DEADLINE_MS = 500;
/** 답을 받지 못했을 때 마지막 답을 쓰는 시간 10초 [가정](ADR-0085) */
export const PAUSE_ANSWER_STALE_MS = 10_000;
/** 열림이 연속 두 번이어도 첫 열림부터 이만큼 지나야 되돌린다 1초 [가정](틱이 바로 이어질 때 ms 사이에 끝나지 않게) */
export const PAUSE_OPEN_MIN_MS = 1_000;
/** 한 틱에서 만료 인덱스를 건너뛰어 읽는 수의 상한 2,000 [가정](ADR-0254 결정 6) */
export const EXPIRY_MAX_OFFSET_PER_TICK = 2_000;

/** 해제의 까닭(지표 seat_hold_released_total{reason}) */
export type HoldReleaseReason = 'user' | 'left' | 'idle' | 'max_stay' | 'restricted';

/** 구매 세션이 잡은 홀드 하나: 홀드 좌석 목록 s:{event:E}:holds:{jti}의 h:{holdId} 칸(좌석 ID는 적힌 차례) */
export interface SessionHoldEntry {
  holdId: string;
  seatIds: string[];
}

/** 어느 홀드를 다루는가 */
export interface HoldTarget {
  eventId: string;
  holdId: string;
  accountId: string;
  purchaseSessionId: string;
  /**
   * 그 홀드의 좌석을 좌석맵 판으로 바꾼 것(1개 이상). 다시 읽기·연장·결제 화면 진입·바꾸기·해제에는 구매 세션의 홀드 좌석 목록에서 읽은 차례 그대로 넘긴다:
   * 좌석 ID들을 쉼표로 이은 글이 '앱이 읽은 목록 글'이고 Lua가 지금 목록과 견준다. 주문 표시에는 주문 항목의 좌석이다
   */
  seats: readonly SeatRef[];
}

/**
 * 목록에서 홀드 하나를 찾은 결과(HoldLifecycle.heldSeats). '없음'과 '모름'은 다르다:
 * - NOT_FOUND: 세대 키가 있고 그 구매 세션의 목록에 이 holdId가 없다(남의 것·없는 것·푼 것)
 * - NOT_READY: 세대 키가 없다. 회차 슬롯을 통째로 잃으면 목록도 함께 사라지고 다시 만들기가 끝나야 돌아오므로, 목록에 있던 홀드인지 알 수 없다.
 *   곧 되살아날 홀드일 수 있어 '없음'으로 답하면 안 된다(ADR-0512 결정 5)
 */
export type HeldSeatsResult = { kind: 'OK'; seatIds: string[] } | { kind: 'NOT_FOUND' } | { kind: 'NOT_READY' };
/** 앱이 목록을 읽은 뒤 같은 구매 세션의 다른 요청이 그 목록을 바꿨다. 아무것도 쓰지 않았고, 부르는 쪽이 목록부터 다시 읽어 부른다(ADR-0512 결정 3) */
export type HoldListChanged = { kind: 'LIST_CHANGED' };
/** frozen: 결제 정지로 멈췄거나 결제 접수 뒤 묶여 시간이 흐르지 않는다(화면이 타이머로 만료 처리하지 않는다) */
export type HoldReadResult = { kind: 'OK'; expiresAtMs: number; extended: boolean; fencingToken: number; frozen: boolean } | { kind: 'NOT_FOUND' } | { kind: 'NOT_READY' } | HoldListChanged;
/**
 * 해제의 갈래. leavePinned가 없으면 좌석이 하나라도 묶였을 때(결제 접수 뒤) 홀드 전체가 PINNED다(사용자의 해제·비우는 바꾸기).
 * 참이면 묶인 좌석을 두고 나머지를 푼다(세션 끝·예매 제한). 이때 PINNED는 묶인 좌석만 남아 풀 것이 없다는 뜻이다
 */
export interface HoldReleaseOptions extends SeatCallOptions {
  leavePinned?: boolean;
}
export type HoldReleaseResult = { kind: 'OK'; released: number } | { kind: 'NOT_FOUND' } | { kind: 'PINNED' } | { kind: 'NOT_READY' } | HoldListChanged;
export type HoldExtendResult = { kind: 'OK'; expiresAtMs: number; fencingToken: number } | { kind: 'NOT_FOUND' } | { kind: 'ALREADY' } | { kind: 'PINNED' } | { kind: 'NOT_READY' } | HoldListChanged;
/** 결제 화면 진입 3분 늘리기 결과. 1회 연장 플래그(ext)를 쓰지 않는다 */
export type HoldGraceResult = { kind: 'OK'; expiresAtMs: number; fencingToken: number } | { kind: 'NOT_FOUND' } | { kind: 'PINNED' } | { kind: 'NOT_READY' } | HoldListChanged;
export type HoldMarkResult = { kind: 'OK'; added: number } | { kind: 'NOT_FOUND' } | { kind: 'NOT_READY' };
/**
 * 홀드 좌석 추가·제거 결과(PATCH /v1/holds/{holdId}/seats). EMPTY 는 남은 좌석이 없어 호출 쪽이 해제로 처리한다.
 * SESSION_ENDED는 구매 세션이 끝나 목록이 닫혔다(좌석을 더하지도 빼지도 않는다)
 */
export type HoldAmendResult =
  | { kind: 'OK'; expiresAtMs: number; fencingToken: number }
  | { kind: 'EMPTY' }
  | { kind: 'SESSION_ENDED' }
  | HoldListChanged
  | { kind: 'NOT_FOUND' }
  | { kind: 'PINNED' }
  | { kind: 'PAUSED' }
  | { kind: 'NOT_READY' }
  | { kind: 'CONFLICT'; seatId: string }
  | { kind: 'REHOLD_WAIT'; seatIds: string[]; availableAtMs: number }
  | { kind: 'QUOTA_EXCEEDED' };
/** 좌석 집합을 바꿀 때의 계산된 좌석 목록과 유효 한도 */
export interface HoldAmendInput {
  /** 이번 요청에서 추가할 좌석(현재 홀드 좌석과 겹쳐도 된다. 이미 내 홀드면 no-op) */
  add: readonly SeatRef[];
  /** 이번 요청에서 제거할 좌석(현재 홀드 좌석과 겹쳐도 된다. 없는 좌석이면 no-op) */
  remove: readonly SeatRef[];
  /** 판매 정책·회차 한도의 유효 1인 한도 */
  limit: number;
}
/** 옮기기·되돌리기 한 묶음의 결과 */
export type HoldFreezeResult = { kind: 'OK'; moved: number; dropped: number; corrupt: number } | { kind: 'NOT_READY' };

export interface HoldSeatView {
  seatId: string;
  label: string;
  tierId: string;
  tierName?: string;
  price: number;
  /** 시야 제한 좌석에만 있다(ADR-0720) */
  restrictedView?: boolean;
}

/** 응답의 좌석 표시 값(openapi Hold.seats·totalAmount). 가격이 없는 등급이 있으면 undefined(두 칸을 뺀다) */
export function holdSeatsView(refs: readonly SeatRef[], config: EventSeatConfig): { seats: HoldSeatView[]; totalAmount: number } | undefined {
  const seats: HoldSeatView[] = [];
  let totalAmount = 0;
  for (const r of refs) {
    const price = config.tierPrices?.[r.tierId];
    if (price === undefined) return undefined;
    totalAmount += price;
    const tierName = config.tierNames?.[r.tierId];
    seats.push({ seatId: r.seatId, label: r.label ?? r.seatId, tierId: r.tierId, ...(tierName !== undefined ? { tierName } : {}), price, ...(r.restrictedView === true ? { restrictedView: true } : {}) });
  }
  return { seats, totalAmount };
}

/** 정렬 집합의 한 쪽을 읽은 결과. malformed는 정수가 아니어서 지운 멤버 수 */
export interface HoldMemberPage {
  indexes: number[];
  malformed: number;
}

/**
 * 좌석 Redis의 홀드 수명 연산(운영 RedisHoldLifecycle, Lua 계약은 adapters/hold-lifecycle-lua.ts).
 * @throws SeatStoreUnavailable 좌석 Redis 일시 장애·메모리 부족
 * @throws Error 키 형이 틀림(PEAKET_CORRUPT_KEY)·스크립트가 모르는 값을 돌려줌
 */
export interface HoldLifecycle {
  /**
   * 구매 세션의 홀드 좌석 목록에서 그 홀드의 좌석 ID들(적힌 차례)을 찾는다. 세대 키를 같은 원자 연산에서 함께 보고, 없으면 NOT_READY다(HeldSeatsResult).
   * 끝난 세션의 목록도 닫힌 채 남아 있는 동안은 찾는다.
   * @throws RangeError 회차 ID·구매 세션 ID·holdId가 KEY_PART가 아님(부르지 않는다) · Error 칸이 망가짐(heldSeatIdsOf)
   */
  heldSeats(eventId: string, purchaseSessionId: string, holdId: string, o?: SeatCallOptions): Promise<HeldSeatsResult>;
  /**
   * 그 구매 세션의 홀드 전부(차례는 정하지 않는다). 망가진 칸은 건너뛴다(그 홀드는 만료로 풀린다).
   * @throws RangeError 회차 ID·구매 세션 ID가 KEY_PART가 아님(부르지 않는다)
   */
  sessionHolds(eventId: string, purchaseSessionId: string, o?: SeatCallOptions): Promise<SessionHoldEntry[]>;
  /**
   * 끝난 구매 세션의 목록을 닫고 그때까지의 홀드를 돌려준다(한 원자 연산, ADR-0512 결정 4). 그 뒤의 홀드·자동 배정·바꾸기는 SESSION_ENDED다.
   * 끝 표시는 CLOSED_LIST_KEEP_MS 동안 남는다. 목록이 없던 세션도, 세대 키가 없는 회차(다시 만드는 중)도 닫는다. 여러 번 불러도 된다. 망가진 칸은 sessionHolds처럼 건너뛴다.
   * @throws RangeError 회차 ID·구매 세션 ID가 KEY_PART가 아님(부르지 않는다)
   */
  closeSession(eventId: string, purchaseSessionId: string, o?: SeatCallOptions): Promise<SessionHoldEntry[]>;
  read(t: HoldTarget, o?: SeatCallOptions): Promise<HoldReadResult>;
  /** 홀드를 풀고 목록에서도 뺀다(한 원자 연산). 일부만 묶인 홀드는 o.leavePinned로 가른다 */
  release(t: HoldTarget, keepUntilMs: number, o?: HoldReleaseOptions): Promise<HoldReleaseResult>;
  extend(t: HoldTarget, o?: SeatCallOptions): Promise<HoldExtendResult>;
  /** 결제 화면 진입 3분 늘리기(ext를 쓰지 않고 만료만 더한다) */
  grace(t: HoldTarget, o?: SeatCallOptions): Promise<HoldGraceResult>;
  /** 기존 홀드에 좌석을 추가·제거한다(목록까지 한 원자 연산) */
  amend(t: HoldTarget, change: HoldAmendInput, keepUntilMs: number, o?: SeatCallOptions): Promise<HoldAmendResult>;
  markOrdered(t: HoldTarget, maxStayMs: number, keepUntilMs: number, o?: SeatCallOptions): Promise<HoldMarkResult>;
  /** ordered를 앞에서 limit개 읽는다(건너뛰기 없음, 옮기면 빠진다) */
  orderedPage(eventId: string, limit: number): Promise<HoldMemberPage>;
  /** paused를 읽는다. dueBeforeMs가 있으면 점수가 그 이하인 것만(최대 체류 회수) */
  frozenPage(eventId: string, limit: number, dueBeforeMs?: number): Promise<HoldMemberPage>;
  frozenCount(eventId: string): Promise<number>;
  freeze(eventId: string, pausedSinceMs: number, keepUntilMs: number, indexes: readonly number[]): Promise<HoldFreezeResult>;
  thaw(eventId: string, keepUntilMs: number, indexes: readonly number[]): Promise<HoldFreezeResult>;
}

/** 새 결제 일시 정지 조회(booking NewPaymentPauses를 main.ts가 잇는다) */
export type PaymentPauseAnswer = { status: 'OK'; pauses: readonly { eventId: string; pausedSinceMs: number }[] } | { status: 'FAILED' };
export interface PaymentPauseSource {
  read(eventIds: readonly string[], o: { deadlineMs: number }): Promise<PaymentPauseAnswer>;
}

/** 회차 하나의 정지 판단 */
export type EventPauseState =
  /** 정지 중: 옮기고 회수를 건너뛴다 */
  | { kind: 'PAUSED'; sinceMs: number }
  /** 확실히 열림(연속 두 번 열림, 또는 답 없음 10초): 되돌린다 */
  | { kind: 'OPEN' }
  /** 판단을 미룬다(한 번만 열림을 봤거나 아직 답을 받은 적이 없다): 옮기지도 되돌리지도 않는다 */
  | { kind: 'UNSETTLED' };
