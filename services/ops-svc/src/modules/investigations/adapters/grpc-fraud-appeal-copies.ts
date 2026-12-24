// core-svc FraudAppealViewService.SetFraudAppealView gRPC 클라이언트. 팬 소명 화면 사본을 바꾼다.
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { coreV1Core } from '@peaket/contracts/proto';
import { createGrpcClient, INTERNAL_GRPC_CALLER_HEADER, INTERNAL_GRPC_TOKEN_HEADER, type GrpcLbProfile } from '@peaket/platform';
import type { FraudAppealCopy, FraudAppealCopySender } from '../application/fraud-appeal-copy-sync.js';
import type { AppealNoticeReceipt } from '../domain/appeal-notice.js';

const PROTO_LOAD_OPTIONS: protoLoader.Options = { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true };
const DEADLINE_MS = 5_000;
const CALLER = 'ops-svc';
const TS = (ms: number) => ({ seconds: Math.floor(ms / 1_000), nanos: (ms % 1_000) * 1_000_000 });
type Unary = (req: object, md: grpc.Metadata, opts: grpc.CallOptions, cb: (e: grpc.ServiceError | null, v?: Record<string, unknown>) => void) => grpc.ClientUnaryCall;

const DELIVERY: Record<string, AppealNoticeReceipt['delivery']> = {
  FRAUD_APPEAL_NOTICE_DELIVERY_PENDING: 'PENDING',
  FRAUD_APPEAL_NOTICE_DELIVERY_DELIVERED: 'DELIVERED',
  FRAUD_APPEAL_NOTICE_DELIVERY_FAILED: 'FAILED',
};
/** 옛 core-svc는 전달 상태를 주지 않는다. 모르면 전달되지 않은 것으로 다룬다 */
function receiptOf(v: Record<string, unknown> | undefined): AppealNoticeReceipt {
  const at = v?.notice_delivered_at as { seconds?: number; nanos?: number } | null | undefined;
  return {
    delivery: DELIVERY[String(v?.notice_delivery)] ?? 'UNKNOWN',
    deliveredAtMs: at && typeof at.seconds === 'number' && at.seconds > 0 ? at.seconds * 1_000 + Math.floor((at.nanos ?? 0) / 1_000_000) : null,
  };
}

export class GrpcFraudAppealCopies implements FraudAppealCopySender {
  readonly #client: grpc.Client & { SetFraudAppealView: Unary };
  readonly #token: string | undefined;

  constructor(o: { address: string; profile?: GrpcLbProfile; token?: string }) {
    const def = protoLoader.fromJSON(coreV1Core as Parameters<typeof protoLoader.fromJSON>[0], PROTO_LOAD_OPTIONS);
    const pkg = (grpc.loadPackageDefinition(def) as unknown as { peaket: { core: { v1: Record<string, unknown> } } }).peaket.core.v1;
    const Ctor = pkg.FraudAppealViewService as grpc.ServiceClientConstructor;
    const at = o.address.lastIndexOf(':');
    const port = Number(o.address.slice(at + 1));
    if (at <= 0 || !Number.isInteger(port) || port <= 0 || port > 65_535) throw new Error(`PEAKET_CORE_GRPC_URL은 host:port여야 한다: ${o.address}`);
    this.#client = createGrpcClient(Ctor, {
      host: o.address.slice(0, at),
      port,
      profile: o.profile ?? 'service',
      dependency: 'core-svc',
      timeoutCapMs: DEADLINE_MS,
      caller: CALLER,
    }) as unknown as grpc.Client & { SetFraudAppealView: Unary };
    this.#token = o.token;
  }

  async set(i: FraudAppealCopy): Promise<AppealNoticeReceipt> {
    const metadata = new grpc.Metadata();
    if (this.#token) {
      metadata.set(INTERNAL_GRPC_TOKEN_HEADER, this.#token);
      metadata.set(INTERNAL_GRPC_CALLER_HEADER, CALLER);
    }
    const result = i.actionResult ?? {};
    const cancelled = Array.isArray(i.cancelledTicketIds) ? i.cancelledTicketIds.map(String) : Array.isArray(result.cancelledTicketIds) ? result.cancelledTicketIds.map(String) : [];
    const state = i.state ?? 'OPEN';
    const stateName = state === 'OPEN' ? 'FRAUD_APPEAL_VIEW_STATE_OPEN' : state === 'SUBMITTED' ? 'FRAUD_APPEAL_VIEW_STATE_SUBMITTED' : state === 'ACCEPTED' ? 'FRAUD_APPEAL_VIEW_STATE_ACCEPTED' : state === 'REJECTED' ? 'FRAUD_APPEAL_VIEW_STATE_REJECTED' : 'FRAUD_APPEAL_VIEW_STATE_EXPIRED';
    const priority = (i.priorityPurchases ?? []).map((g) => ({
      grant_id: String(g.grantId ?? ''),
      seat_label: String(g.seatLabel ?? ''),
      price: Number(g.price ?? 0),
      expires_at: TS(typeof g.expiresAt === 'string' ? Date.parse(g.expiresAt) : Number(g.expiresAtMs ?? 0)),
      status: String(g.status ?? 'OFFERED'),
    }));
    return new Promise<AppealNoticeReceipt>((resolve, reject) => {
      this.#client.SetFraudAppealView(
        {
          account_id: i.accountId,
          case_id: i.caseId,
          event_id: i.eventId,
          reason_categories: [...(i.reasonCategories ?? [])],
          ...(i.dueAtMs === undefined ? {} : { due_at: TS(i.dueAtMs) }),
          locked_ticket_ids: [...(i.lockedTicketIds ?? (Array.isArray(result.lockedTicketIds) ? result.lockedTicketIds.map(String) : []))],
          lock_active: i.lockActive,
          ...(i.lockExpiresAtMs === undefined || i.lockExpiresAtMs === null ? {} : { lock_expires_at: TS(i.lockExpiresAtMs) }),
          state: stateName,
          version: i.version,
          ...(i.objectionDueAtMs === null ? {} : { objection_due_at: TS(i.objectionDueAtMs) }),
          ...(i.objectionState ? { objection_state: i.objectionState } : {}),
          ...(i.objectionNote ? { objection_note: i.objectionNote } : {}),
          ...(i.restrictedUntilMs === undefined || i.restrictedUntilMs === null ? {} : { restricted_until: TS(i.restrictedUntilMs) }),
          ...(cancelled.length > 0 ? { cancelled_ticket_ids: cancelled } : {}),
          party: i.party ?? 'PAYER',
          held_ticket_ids: [...(i.heldTicketIds ?? [])],
          excluded_ticket_ids: [...(i.excludedTicketIds ?? [])],
          priority_purchases: priority,
          ...(i.caseStatus ? { case_status: i.caseStatus } : {}),
        },
        metadata,
        { deadline: Date.now() + DEADLINE_MS },
        (e, v) => (e ? reject(e) : resolve(receiptOf(v))),
      );
    });
  }

  close(): void {
    this.#client.close();
  }
}
