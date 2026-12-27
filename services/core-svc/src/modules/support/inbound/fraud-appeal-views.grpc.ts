// F-04-15 core-svc FraudAppealViewService gRPC(ops-svc → core-svc). 동결 로컬.
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { coreV1Core } from '@peaket/contracts/proto';
import { type GrpcServiceBinding, INTERNAL_GRPC_CALLER_HEADER, INTERNAL_GRPC_TOKEN_HEADER } from '@peaket/platform';
import { applyFraudAppealView } from '../application/support-appeals.js';
import type { BookingRestrictionViews, FraudAppealNoticePort, FraudAppealViews, FraudRequestDeliveryView, RestrictionNoticePort } from '../domain/ports.js';
import { bookingRestrictionViewHandlers } from './booking-restriction-views.grpc.js';

const OPTIONS: protoLoader.Options = { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true };
/** protobuf Timestamp(초·나노)를 ms로 푼다. 없거나 모양이 틀리면 null */
const ts = (v: unknown): number | null => {
  if (!v || typeof v !== 'object') return null;
  const o = v as { seconds?: number; nanos?: number };
  return typeof o.seconds === 'number' ? o.seconds * 1_000 + Math.floor((o.nanos ?? 0) / 1_000_000) : null;
};
/** proto enum 이름에서 접두사를 떼어 상태 값만 남긴다. 값이 없으면 OPEN */
const stateOf = (v: unknown): string => (typeof v === 'string' ? v.replace('FRAUD_APPEAL_VIEW_STATE_', '') : 'OPEN');
/** proto 요청(keepCase라 밑줄 이름)을 유스케이스 입력으로 푼다. 취소 티켓·제한 시각이 있을 때만 actionResult를 싣는다 */
const requestOf = (r: Record<string, any>): Record<string, any> => {
  const cancelled = Array.isArray(r.cancelled_ticket_ids) ? r.cancelled_ticket_ids.map(String) : [];
  const restricted = ts(r.restricted_until);
  const actionResult = cancelled.length > 0 || restricted !== null ? { cancelledTicketIds: cancelled, ...(restricted === null ? {} : { restrictedUntilMs: restricted }) } : undefined;
  return {
    accountId: r.account_id,
    caseId: r.case_id,
    eventId: r.event_id,
    party: r.party || 'PAYER',
    reasonCategories: r.reason_categories ?? [],
    dueAtMs: ts(r.due_at),
    lockedTicketIds: r.locked_ticket_ids ?? [],
    heldTicketIds: r.held_ticket_ids ?? [],
    excludedTicketIds: r.excluded_ticket_ids ?? [],
    lockActive: r.lock_active === true,
    lockExpiresAtMs: ts(r.lock_expires_at),
    state: stateOf(r.state),
    objectionDueAtMs: ts(r.objection_due_at),
    objectionState: r.objection_state || 'NONE',
    objectionNote: r.objection_note || null,
    ...(actionResult ? { actionResult } : {}),
    priorityPurchases: (r.priority_purchases ?? []).map((p: any) => ({ grantId: p.grant_id, seatLabel: p.seat_label, price: p.price, expiresAtMs: ts(p.expires_at), status: p.status })),
    version: r.version ?? 0,
    ...(r.case_status ? { caseStatus: r.case_status } : {}),
  };
};

const deliveryOf = (d: FraudRequestDeliveryView | undefined): Record<string, unknown> =>
  !d || d.status === 'NONE'
    ? {}
    : {
        notice_delivery: `FRAUD_APPEAL_NOTICE_DELIVERY_${d.status}`,
        ...(d.deliveredAt ? { notice_delivered_at: { seconds: Math.floor(d.deliveredAt.getTime() / 1_000), nanos: (d.deliveredAt.getTime() % 1_000) * 1_000_000 } } : {}),
      };

export interface SupportViewOptions {
  readonly token?: string;
  readonly views: FraudAppealViews;
  readonly restrictions: BookingRestrictionViews;
  /** 소명·조치 알림. 없으면 사본만 쓰고 전달 상태를 주지 않는다 */
  readonly notices?: FraudAppealNoticePort;
  readonly restrictionNotices?: RestrictionNoticePort;
  readonly now?: () => number;
}

/**
 * 소명 사본(FraudAppealViewService)과 예매 제한 사본(BookingRestrictionViewService)을 받는 처리기. 내부 토큰이 설정됐으면 토큰을 확인하고,
 * 호출자 머리가 있으면 ops-svc인지 본다. ops-svc는 다른 core 서비스와 같은 업무 포트(PEAKET_CORE_GRPC_URL)로 부른다.
 */
export function supportViewServices(o: SupportViewOptions): GrpcServiceBinding[] {
  const def = protoLoader.fromJSON(coreV1Core as Parameters<typeof protoLoader.fromJSON>[0], OPTIONS);
  const pkg = (grpc.loadPackageDefinition(def) as unknown as { peaket: { core: { v1: Record<string, any> } } }).peaket.core.v1;
  const restrictions = bookingRestrictionViewHandlers({ ...(o.token ? { token: o.token } : {}), views: o.restrictions, ...(o.restrictionNotices ? { notices: o.restrictionNotices } : {}) });
  const appeals: grpc.UntypedServiceImplementation = {
    SetFraudAppealView: (call: grpc.ServerUnaryCall<Record<string, any>, unknown>, cb: grpc.sendUnaryData<unknown>) => {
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
      void applyFraudAppealView(o.views, requestOf(call.request), (o.now ?? Date.now)(), o.notices)
        .then((v) => cb(null, deliveryOf(v.delivery)))
        .catch((e: unknown) => cb({ name: 'Internal', message: String(e), code: grpc.status.INTERNAL } as grpc.ServiceError));
    },
  };
  return [
    { definition: pkg.BookingRestrictionViewService.service, handlers: restrictions },
    { definition: pkg.FraudAppealViewService.service, handlers: appeals },
  ];
}

/** 위 두 서비스만 여는 전용 포트(PEAKET_SUPPORT_GRPC_PORT를 준 옛 로컬 설정) */
export function startSupportGrpc(o: SupportViewOptions & { port: number }): grpc.Server {
  const server = new grpc.Server();
  for (const s of supportViewServices(o)) server.addService(s.definition, s.handlers);
  server.bindAsync(`0.0.0.0:${o.port}`, grpc.ServerCredentials.createInsecure(), (err, port) => {
    if (err) throw err;
    server.start();
    void port;
  });
  return server;
}
