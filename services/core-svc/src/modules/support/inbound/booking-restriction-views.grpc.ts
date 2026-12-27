// F-04-15 core-svc BookingRestrictionViewService gRPC(ops-svc → core-svc). 예매 제한의 화면용 사본(docs/data.md §3 sup:rst:{account}).
// 부르는 쪽은 ops-svc만이고(fraud-appeal-views.grpc.ts와 같은 내부 토큰·부르는 쪽 확인), 판 번호가 클 때만 반영한다.
import * as grpc from '@grpc/grpc-js';
import { INTERNAL_GRPC_CALLER_HEADER, INTERNAL_GRPC_TOKEN_HEADER } from '@peaket/platform';
import { applyBookingRestrictionView } from '../application/booking-restrictions.js';
import type { BookingRestrictionViews, RestrictionNoticePort } from '../domain/ports.js';

type Req = Record<string, unknown>;

/** proto-loader가 만든 Timestamp를 내부 칸(`*Ms`)으로 옮긴다. 없으면 undefined, 모양이 틀리면 NaN(정규화가 INVALID_ARGUMENT로 만든다). */
const ts = (v: unknown): number | undefined => {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'object') return Number.NaN;
  const o = v as { seconds?: unknown; nanos?: unknown };
  const seconds = typeof o.seconds === 'number' ? o.seconds : Number(o.seconds);
  const nanos = o.nanos === undefined ? 0 : typeof o.nanos === 'number' ? o.nanos : Number(o.nanos);
  if (!Number.isSafeInteger(seconds) || seconds < 0 || !Number.isSafeInteger(nanos) || nanos < 0 || nanos >= 1_000_000_000) return Number.NaN;
  // proto-loader의 defaults:true가 빈 시각을 0초로 채우는 경우가 있어 1970-01-01은 '없음'으로 본다(제한 시각에 의미가 없다).
  if (seconds === 0 && nanos === 0) return undefined;
  return seconds * 1000 + Math.floor(nanos / 1_000_000);
};

const requestOf = (r: Record<string, any>): Record<string, any> => ({
  accountId: r.account_id,
  restrictionId: r.restriction_id,
  state: r.state,
  reasonCode: r.reason_code,
  startsAtMs: ts(r.starts_at),
  endsAtMs: ts(r.ends_at),
  appealDueAtMs: ts(r.appeal_due_at),
  version: r.version,
});

export interface BookingRestrictionViewGrpcOptions {
  readonly token?: string;
  readonly views: BookingRestrictionViews;
  /** 예매 제한을 팬에게 알린다. 없으면 사본만 쓴다 */
  readonly notices?: RestrictionNoticePort;
}

export function bookingRestrictionViewHandlers(o: BookingRestrictionViewGrpcOptions): grpc.UntypedServiceImplementation {
  const SetBookingRestrictionView: grpc.handleUnaryCall<Req, { changed: boolean }> = (call, cb) => {
    const token = call.metadata.get(INTERNAL_GRPC_TOKEN_HEADER)[0];
    if (o.token && token !== o.token) {
      cb({ name: 'Unauthenticated', message: 'internal token', code: grpc.status.UNAUTHENTICATED } as grpc.ServiceError);
      return;
    }
    const caller = call.metadata.get(INTERNAL_GRPC_CALLER_HEADER)[0];
    if (caller && caller !== 'ops-svc') {
      cb({ name: 'PermissionDenied', message: 'caller', code: grpc.status.PERMISSION_DENIED } as grpc.ServiceError);
      return;
    }
    void applyBookingRestrictionView(o.views, requestOf(call.request), o.notices)
      .then((r) => cb(null, { changed: r.changed }))
      .catch((e: unknown) => {
        if (e instanceof RangeError) {
          cb({ name: 'InvalidArgument', message: e.message, code: grpc.status.INVALID_ARGUMENT } as grpc.ServiceError);
          return;
        }
        cb({ name: 'Internal', message: String(e), code: grpc.status.INTERNAL } as grpc.ServiceError);
      });
  };
  return { SetBookingRestrictionView };
}
