// 유보석·초대권 모듈의 포트(ADR-0710~0712). 구현은 adapters에 있다.
import type { InvitationListAccess } from './invitation-access.js';
import type { Invitation, Recipient } from './invitation.js';
import type { ReleaseCause, ReservationActor, ReservationReason, ReservedSeat, ReservedSeatEvent, SeatSpot, TierSeats } from './reserved-seat.js';

/** 새로 유보할 좌석들. 까닭과 시각은 모두 같다 */
export interface NewReservations {
  readonly eventId: string;
  readonly seats: readonly { readonly reservationId: string; readonly spot: SeatSpot }[];
  readonly reason: ReservationReason;
  readonly note?: string;
  readonly releaseAtMs?: number;
  readonly actor: ReservationActor;
  readonly nowMs: number;
}

/** 막은 좌석이 있으면 아무것도 바꾸지 않은 것이다 */
export type SeatClaim = { readonly ok: true } | { readonly ok: false; readonly seatIds: readonly string[] };
/** GONE: 이미 풀렸거나 그 회차의 유보석이 아니다. INVITED: 초대권이 나갔다 */
export type ReservationRefusal = 'GONE' | 'INVITED';

/** 유보 줄. 좌석 저장소와 맞추는 데 필요한 값만 */
export type ReservationSpot = Pick<ReservedSeat, 'reservationId' | 'eventId' | 'spot'>;
export interface UnsyncedReservation extends ReservationSpot {
  /** 좌석 저장소에 있어야 하는 모습 */
  readonly shouldHold: boolean;
}

export interface EventSeatCounts {
  readonly eventId: string;
  readonly soldSeats: number;
  readonly reserved: readonly { readonly sectionId: string; readonly tierId: string; readonly seats: number }[];
}

/** 회차의 유보석이 바뀐 기록. 등급마다 그때 늘거나 준 좌석 수다 */
export interface ReservedSeatChanges {
  readonly eventId: string;
  /** 바뀐 횟수. 기록은 더하기만 하므로 클수록 새것이고, 한 번도 바뀌지 않았으면 0이다 */
  readonly revision: number;
  /** 이른 것부터 */
  readonly changes: readonly { readonly tierId: string; readonly atMs: number; readonly change: number }[];
}

/**
 * 유보 저장소. 상태를 바꾸는 연산은 유보 줄, 판매 표(seat_sale), 바뀐 기록을 한 트랜잭션에 쓴다.
 * 좌석 저장소와 아직 맞지 않은 줄은 따로 표시해 두고 markSynced가 지운다
 */
export interface ReservedSeatStore {
  /** 판매를 연 적이 있는가. 연 적이 없으면 좌석 저장소에 그 회차가 없다 */
  saleOpened(eventId: string): Promise<boolean>;
  eventCancelled(eventId: string): Promise<boolean>;
  /** 유보를 시작한다고 적는다(PLACING). 이미 유보한 좌석이 막는다 */
  place(q: NewReservations): Promise<SeatClaim>;
  /** PLACING → HELD와 판매 표의 RESERVED 줄. 결제 중이거나 팔린 좌석이 막는다. storeHeld는 좌석 저장소에서 이미 잡았는가 */
  hold(q: { eventId: string; reservationIds: readonly string[]; storeHeld: boolean; actor: ReservationActor; nowMs: number }): Promise<SeatClaim>;
  /** PLACING인 줄만 끝낸다(NOT_PLACED). 끝낸 줄을 준다 */
  abandon(q: { reservationIds: readonly string[]; nowMs: number }): Promise<ReservationSpot[]>;
  /** 고른 유보석을 모두 푼다. 하나라도 풀 수 없으면 아무것도 풀지 않는다 */
  release(q: { eventId: string; reservationIds: readonly string[]; actor: ReservationActor; nowMs: number }): Promise<ReservationSpot[] | ReservationRefusal>;
  /** 조건에 맞고 초대권이 없는 유보석을 푼다. 한 번에 limit석까지 */
  releaseMatching(q: { eventId: string; match: { readonly dueByMs: number } | { readonly reasons: readonly ReservationReason[] }; cause: Extract<ReleaseCause, 'SCHEDULED' | 'BOX_OFFICE'>; limit: number; nowMs: number }): Promise<ReservationSpot[]>;
  /** releaseAtMs가 없으면 자동으로 풀지 않는다 */
  reschedule(q: { eventId: string; reservationIds: readonly string[]; releaseAtMs?: number; actor: ReservationActor; nowMs: number }): Promise<ReservedSeat[] | ReservationRefusal>;
  /** 유보 중인 좌석. 구역과 자리 차례다 */
  list(eventId: string): Promise<ReservedSeat[]>;

  dueEvents(nowMs: number, limit: number): Promise<string[]>;
  /** 매표소가 열려 있고 그 까닭의 유보석이 남은 회차 */
  boxOfficeEvents(reasons: readonly ReservationReason[], limit: number): Promise<string[]>;
  /** 준 차례대로 회차마다 팔린 좌석(결제가 끝난 줄)과 구역·등급별 유보석 수 */
  seatCounts(eventIds: readonly string[]): Promise<EventSeatCounts[]>;
  /** 준 차례대로 회차마다 유보석이 바뀐 기록. 끝까지 하지 못하고 되돌린 유보는 넣지 않는다 */
  seatChanges(eventIds: readonly string[]): Promise<ReservedSeatChanges[]>;
  /** 준 좌석 가운데 판매 표에 살아 있는 줄(결제 중, 팔림, 유보)이 없는 좌석 */
  unsoldSeatIds(eventId: string, seatIds: readonly string[]): Promise<ReadonlySet<string>>;
  /** 적은 뒤 끝나지 않고 beforeMs보다 오래된 줄의 번호 */
  stalePlacements(beforeMs: number, limit: number): Promise<string[]>;
  /** 판매를 연 회차에서 좌석 저장소와 맞지 않은 줄. eventId를 주면 그 회차만 */
  unsynced(q: { beforeMs: number; limit: number; eventId?: string }): Promise<UnsyncedReservation[]>;
  markSynced(reservationIds: readonly string[]): Promise<void>;
  /** 맞추지 못한 줄을 뒤로 민다. 한 회차의 실패가 다른 회차를 막지 않게 한다 */
  postponeSync(reservationIds: readonly string[], nowMs: number): Promise<void>;
  /** 가장 오래 맞지 않은 줄의 시각 */
  oldestUnsyncedAt(): Promise<number | undefined>;
}

export interface NewInvitations {
  readonly eventId: string;
  readonly invitations: readonly { readonly invitationId: string; readonly reservationId: string }[];
  readonly recipient: Recipient;
  /** 이 회차에 살아 있을 수 있는 수 */
  readonly limit: number;
  /** 이름을 지울 시각 */
  readonly personalDataUntilMs: number;
  readonly actor: ReservationActor;
  readonly nowMs: number;
}
export type InvitationRefusal = ReservationRefusal | 'NOT_INVITABLE' | 'LIMIT';

/** 초대권 저장소. 상태를 바꾸는 연산은 지금 상태를 조건으로 건 쓰기와 바뀐 기록을 한 트랜잭션에 쓰고, 조건이 맞지 않으면 false다 */
export interface InvitationStore {
  /** 유보 줄을 잠그고 상한을 센 뒤 ISSUING으로 만든다. 그 좌석의 자동으로 풀 시각을 지운다 */
  create(q: NewInvitations): Promise<Invitation[] | InvitationRefusal>;
  find(q: { eventId: string; invitationId: string }): Promise<Invitation | undefined>;
  activeCount(eventId: string): Promise<number>;
  /** 그 회차의 초대권 모두(새것부터)와 접속기록을 한 트랜잭션에서 다룬다. 기록을 쓰지 못하면 던진다 */
  listRecorded(eventId: string, accessOf: (count: number) => InvitationListAccess): Promise<Invitation[]>;
  /** 끝나지 않은 초대권. 좌석 차례다 */
  active(eventId: string): Promise<Invitation[]>;

  /** ISSUING → ISSUED. 세대가 다르면 적지 않는다 */
  saveTicket(q: { invitationId: string; generation: number; ticketId: string; nowMs: number }): Promise<boolean>;
  confirmPrint(q: { invitationId: string; actor: ReservationActor; nowMs: number }): Promise<boolean>;
  /** 앞 표를 무효로 한 뒤: ISSUED → ISSUING, 세대 +1, 표 번호와 인쇄 시각을 비운다 */
  nextGeneration(q: { invitationId: string; from: number; detail: string; actor: ReservationActor; nowMs: number }): Promise<boolean>;
  /** 표를 무효로 한 뒤: ISSUED → 끝 */
  end(q: { invitationId: string; generation: number; status: 'RECLAIMED' | 'EVENT_CANCELLED'; actor: ReservationActor; nowMs: number }): Promise<boolean>;

  /** 표를 만들 때가 된 초대권을 잡는다(다음 시각을 미리 민다) */
  claimIssuing(q: { nowMs: number; holdMs: number; limit: number }): Promise<Invitation[]>;
  scheduleIssue(invitationId: string, atMs: number): Promise<void>;
  /** 회차 취소가 확정됐는데 표가 살아 있는 초대권 */
  ofCancelledEvents(limit: number): Promise<Invitation[]>;
  oldestIssuingAt(): Promise<number | undefined>;

  /** 이름을 지울 때가 된 회차 */
  personalDataDue(nowMs: number, limit: number): Promise<string[]>;
  /** 이름과 번호를 비운다. 지운 초대권 수 */
  clearPersonalData(eventId: string, nowMs: number): Promise<number>;
  /** 회차가 연기돼 지울 시각을 옮긴다 */
  keepPersonalDataUntil(eventId: string, untilMs: number): Promise<void>;
}

export type SeatState = 'FREE' | 'TAKEN' | 'RESERVED';

/** 좌석맵과 회차 설정 */
export interface ReservedSeatCatalog {
  /** 회차가 없거나 좌석맵이 확정되지 않았으면 undefined */
  event(eventId: string): Promise<ReservedSeatEvent | undefined>;
  /** 하나라도 판매 대상이 아니면 undefined */
  spots(eventId: string, seatIds: readonly string[]): Promise<SeatSpot[] | undefined>;
  tiers(eventId: string): Promise<TierSeats[]>;
  sections(eventId: string): Promise<{ sectionId: string; name: string }[]>;
  /** 구역의 판매 대상 좌석. 모르는 구역이면 빈 목록 */
  sectionSpots(eventId: string, sectionId: string): Promise<SeatSpot[]>;
  /** 지금 좌석맵에서 팔지만 '시야 제한'이 적혀 있지 않은 좌석의 ID(ADR-0720). 판매 제외로 바뀐 좌석은 팔리지 않으므로 넣지 않는다. 좌석맵을 읽지 못하면 던진다 */
  unmarkedViewSeatIds(eventId: string, seatIds: readonly string[]): Promise<ReadonlySet<string>>;
  /** 시야 제한 좌석의 ID. 초대권의 종이에 적는다 */
  restrictedViewSeatIds(eventId: string, seatIds: readonly string[]): Promise<ReadonlySet<string>>;
  /** 좌석 저장소에서 비지 않은 좌석의 ID. 읽지 못하면 undefined */
  takenSeatIds(eventId: string, spots: readonly SeatSpot[]): Promise<ReadonlySet<string> | undefined>;
}

export interface ReservedSeatSignals {
  backlog(q: { readonly unsyncedOldestSeconds: number; readonly issuingOldestSeconds: number }): void;
}

export interface ReservedSeatLogger {
  info(obj: object, msg: string): void;
  warn(obj: object, msg: string): void;
  error(obj: object, msg: string): void;
}
