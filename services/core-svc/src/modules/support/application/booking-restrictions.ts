// F-04-15 support 응용: 예매 제한의 화면용 사본을 읽어 팬 화면 모양으로 바꾸고, ops-svc의 SetBookingRestrictionView를 반영한다.
// 정본: docs/api/openapi.yaml `GET /v1/booking-restrictions/me`(BookingRestrictionStatus), core.proto BookingRestrictionViewService,
// docs/data.md §3 `sup:rst:{account}`, docs/features/queue-admission.md §6 '화면용 사본'.
import { bookingRestrictionStatus, normalizeBookingRestrictionView } from '../domain/booking-restriction.js';
import type { BookingRestrictionViews, RestrictionNoticePort } from '../domain/ports.js';

export interface SupportBookingRestrictionsDeps {
  readonly restrictions: BookingRestrictionViews;
  readonly now: () => number;
}

export class SupportBookingRestrictions {
  constructor(private readonly d: SupportBookingRestrictionsDeps) {}

  /** 팬 본인의 사본만 답한다. 키가 없거나 LIFTED·EXPIRED면 NONE이다. */
  async me(actor: { accountId: string }): Promise<Record<string, unknown>> {
    const v = await this.d.restrictions.get(actor.accountId);
    return bookingRestrictionStatus(v, this.d.now());
  }
}

/** gRPC 처리기와 시험이 같은 정규화를 쓰게 한다. 판 번호가 크지 않으면 저장소가 바꾸지 않고 changed false다. */
export async function applyBookingRestrictionView(views: BookingRestrictionViews, request: Record<string, any>, notices?: RestrictionNoticePort, nowMs = Date.now()): Promise<{ changed: boolean }> {
  const v = normalizeBookingRestrictionView(request);
  // 부정 예매로 걸린 제한은 조치 알림(FRAUD_ACTION_NOTICE)이 함께 알린다(notify §4.5)
  if (notices && v.state === 'ACTIVE' && v.reasonCode === 'ABUSE' && v.appealDueAtMs !== null && nowMs < v.appealDueAtMs) {
    const before = await views.get(v.accountId);
    // 사본보다 먼저 알린다. 여기서 멈추면 ops-svc가 같은 판을 다시 보낸다
    if (!before || before.version < v.version) await notices.restricted({ accountId: v.accountId, restrictionId: v.restrictionId, endsAtMs: v.endsAtMs, appealDueAtMs: v.appealDueAtMs });
  }
  return views.set(v);
}
