// core-svc ReclaimAppealService gRPC(ops-svc → core-svc, ADR-0623). 회수 예고·결과를 받고 소명 글을 준다.
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { coreV1Core } from '@peaket/contracts/proto';
import { type GrpcServiceBinding, INTERNAL_GRPC_CALLER_HEADER, INTERNAL_GRPC_TOKEN_HEADER } from '@peaket/platform';
import type { SupportReclaims } from '../application/reclaim-appeals.js';
import type { ReclaimOutcome } from '../domain/reclaim-appeal.js';

const OPTIONS: protoLoader.Options = { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Req = Record<string, unknown>;
type Call = grpc.ServerUnaryCall<Req, Req>;

/** 모르는 결과 이름은 undefined다(잘못 온 결과를 '아직 정해지지 않음'으로 읽지 않는다) */
const OUTCOMES: Readonly<Record<string, ReclaimOutcome | null>> = {
  RECLAIM_APPEAL_OUTCOME_UNSPECIFIED: null,
  RECLAIM_APPEAL_OUTCOME_NOT_RECLAIMED: 'NOT_RECLAIMED',
  RECLAIM_APPEAL_OUTCOME_RECLAIMED: 'RECLAIMED',
};
const msOf = (v: unknown): number | null => {
  const t = v as { seconds?: unknown; nanos?: unknown } | null | undefined;
  return typeof t?.seconds === 'number' ? t.seconds * 1_000 + Math.floor(Number(t.nanos ?? 0) / 1_000_000) : null;
};
const failure = (code: grpc.status, details: string) => ({ code, details }) as grpc.ServiceError;

export interface ReclaimAppealGrpcOptions {
  readonly reclaims: Pick<SupportReclaims, 'apply' | 'appeal'>;
  /** 내부 공유 토큰. 없으면 검사하지 않는다(local·ci) */
  readonly token?: string;
  readonly onError?: (method: string, err: unknown) => void;
}

export function reclaimAppealService(o: ReclaimAppealGrpcOptions): GrpcServiceBinding {
  const def = protoLoader.fromJSON(coreV1Core as Parameters<typeof protoLoader.fromJSON>[0], OPTIONS);
  const pkg = (grpc.loadPackageDefinition(def) as unknown as { peaket: { core: { v1: { ReclaimAppealService: grpc.ServiceClientConstructor } } } }).peaket.core.v1;

  const handler = (method: string, run: (req: Req) => Promise<Req>) => (call: Call, cb: grpc.sendUnaryData<Req>) => {
    if (o.token && call.metadata.get(INTERNAL_GRPC_TOKEN_HEADER)[0] !== o.token) return cb(failure(grpc.status.UNAUTHENTICATED, 'internal gRPC token required'));
    const caller = call.metadata.get(INTERNAL_GRPC_CALLER_HEADER)[0];
    if (caller && caller !== 'ops-svc') return cb(failure(grpc.status.PERMISSION_DENIED, 'ops-svc만 부를 수 있습니다'));
    if (!UUID.test(String(call.request.approval_id ?? ''))) return cb(failure(grpc.status.INVALID_ARGUMENT, 'approval_id는 UUID여야 합니다'));
    run(call.request).then(
      (v) => cb(null, v),
      (e: unknown) => {
        if (typeof (e as { code?: unknown }).code === 'number') return cb(e as grpc.ServiceError);
        o.onError?.(method, e);
        cb(failure(grpc.status.INTERNAL, '처리하지 못했습니다'));
      },
    );
  };

  const handlers: grpc.UntypedServiceImplementation = {
    SetReclaimAppealView: handler('SetReclaimAppealView', async (r) => {
      const [approvalId, accountId, eventId, ticketId] = [r.approval_id, r.account_id, r.event_id, r.ticket_id].map((x) => String(x ?? ''));
      const dueAtMs = msOf(r.due_at);
      const outcome = OUTCOMES[String(r.outcome)];
      if (![accountId, eventId, ticketId].every((id) => UUID.test(id!)) || dueAtMs === null || outcome === undefined) throw failure(grpc.status.INVALID_ARGUMENT, '회수 예고의 값이 올바르지 않습니다');
      await o.reclaims.apply({ approvalId: approvalId!, accountId: accountId!, eventId: eventId!, ticketId: ticketId!, seatLabel: String(r.seat_label ?? '') || null, dueAtMs, outcome });
      return {};
    }),
    GetReclaimAppeal: handler('GetReclaimAppeal', async (r) => {
      const a = await o.reclaims.appeal(String(r.approval_id));
      if (!a) throw failure(grpc.status.NOT_FOUND, '낸 소명이 없습니다');
      return { body: a.body, submitted_at: { seconds: Math.floor(a.submittedAtMs / 1_000), nanos: (a.submittedAtMs % 1_000) * 1_000_000 } };
    }),
  };
  return { definition: pkg.ReclaimAppealService.service, handlers };
}
