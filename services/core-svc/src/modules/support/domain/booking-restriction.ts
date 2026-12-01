// F-04-15 예매 제한의 화면용 사본(core.proto BookingRestrictionViewService, docs/data.md §3 `sup:rst:{account}`, FR-061).
// 집행 사본(`q:rst`·`s:rst`)이 아니라 팬 화면(`GET /v1/booking-restrictions/me`)에 답하는 값이다.
// openapi BookingRestrictionStatus: 상태는 NONE·ACTIVE뿐이고 LIFTED·EXPIRED는 NONE으로 보인다. EXPIRED는 받는 쪽이 끝 시각으로 판단한다(proto 주석).
export type BookingRestrictionViewState = 'ACTIVE' | 'LIFTED';

export interface BookingRestrictionViewRecord {
  readonly accountId: string;
  /** ops DB booking_restriction.id. 소명 제출(POST /v1/appeals, kind RESTRICTION)의 targetId다. */
  readonly restrictionId: string;
  readonly state: BookingRestrictionViewState;
  /** booking_restriction.reason_code. 비면 화면에 null로 준다. */
  readonly reasonCode: string;
  readonly startsAtMs: number | null;
  /** 끝이 정해지지 않았으면 null. 이 시각이 지나면 EXPIRED로 보아 NONE이다. */
  readonly endsAtMs: number | null;
  readonly appealDueAtMs: number | null;
  /** 판 번호. 계정마다 늘어나기만 하고 더 큰 판만 사본을 덮는다. */
  readonly version: number;
}

const text = (v: unknown): string => (typeof v === 'string' ? v : '');
const STATE: Readonly<Record<string, BookingRestrictionViewState>> = {
  ACTIVE: 'ACTIVE',
  LIFTED: 'LIFTED',
  BOOKING_RESTRICTION_VIEW_STATE_ACTIVE: 'ACTIVE',
  BOOKING_RESTRICTION_VIEW_STATE_LIFTED: 'LIFTED',
};

/** gRPC·시험 입력의 시각을 유닉스 밀리초로 바꾼다. 없거나 비면 null, 모양이 틀리면 RangeError다. */
function msOf(field: string, v: unknown): number | null {
  if (v === undefined || v === null || v === '') return null;
  if (typeof v !== 'number' && typeof v !== 'string') throw new RangeError(`예매 제한 화면용 사본의 ${field}가 시각이 아니다`);
  const n = typeof v === 'number' ? v : Date.parse(v);
  if (!Number.isFinite(n) || n < 0) throw new RangeError(`예매 제한 화면용 사본의 ${field}가 시각이 아니다`);
  return Math.trunc(n);
}

/** gRPC 요청을 내부 사본으로 정규화한다. 모양이 틀리면 RangeError(처리기가 INVALID_ARGUMENT로 답한다). */
export function normalizeBookingRestrictionView(input: Record<string, any>): BookingRestrictionViewRecord {
  const accountId = text(input.accountId ?? input.account_id);
  const restrictionId = text(input.restrictionId ?? input.restriction_id);
  const state = STATE[text(input.state)];
  const version = Number(input.version);
  if (accountId === '') throw new RangeError('예매 제한 화면용 사본의 계정 ID가 비었다');
  if (restrictionId === '') throw new RangeError('예매 제한 화면용 사본의 제한 ID가 비었다');
  if (!state) throw new RangeError('예매 제한 화면용 사본의 상태가 ACTIVE·LIFTED가 아니다');
  if (!Number.isSafeInteger(version) || version < 1) throw new RangeError('예매 제한 화면용 사본의 판 번호가 1 이상 정수가 아니다');
  return {
    accountId,
    restrictionId,
    state,
    reasonCode: text(input.reasonCode ?? input.reason_code),
    startsAtMs: msOf('starts_at', input.startsAtMs ?? input.startsAt ?? input.starts_at),
    endsAtMs: msOf('ends_at', input.endsAtMs ?? input.endsAt ?? input.ends_at),
    appealDueAtMs: msOf('appeal_due_at', input.appealDueAtMs ?? input.appealDueAt ?? input.appeal_due_at),
    version,
  };
}

const iso = (ms: number | null): string | null => (ms === null ? null : new Date(ms).toISOString());

/**
 * 화면에 보일 값을 만든다(openapi `GET /v1/booking-restrictions/me`, BookingRestrictionStatus).
 * 사본이 없거나 LIFTED이거나 끝 시각이 지났으면 NONE이다. ACTIVE면 소명 화면이 쓰는 칸을 채운다.
 */
export function bookingRestrictionStatus(v: BookingRestrictionViewRecord | null, nowMs: number): Record<string, unknown> {
  if (v === null || v.state !== 'ACTIVE' || (v.endsAtMs !== null && v.endsAtMs <= nowMs)) return { status: 'NONE' };
  return {
    status: 'ACTIVE',
    restrictionId: v.restrictionId,
    reasonCode: v.reasonCode === '' ? null : v.reasonCode,
    startsAt: iso(v.startsAtMs),
    endsAt: iso(v.endsAtMs),
    appealDueAt: iso(v.appealDueAtMs),
  };
}
