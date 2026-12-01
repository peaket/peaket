// F-04-15 support 응용: 예매 제한의 화면용 사본을 읽어 팬 화면 모양으로 바꾸고, ops-svc의 SetBookingRestrictionView를 반영한다.
// 정본: docs/api/openapi.yaml `GET /v1/booking-restrictions/me`(BookingRestrictionStatus), core.proto BookingRestrictionViewService,
// docs/data.md §3 `sup:rst:{account}`, docs/features/queue-admission.md §6 '화면용 사본'.
import { bookingRestrictionStatus, normalizeBookingRestrictionView } from '../domain/booking-restriction.js';
import type { BookingRestrictionViews } from '../domain/ports.js';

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
export async function applyBookingRestrictionView(views: BookingRestrictionViews, request: Record<string, any>): Promise<{ changed: boolean }> {
  return views.set(normalizeBookingRestrictionView(request));
}
