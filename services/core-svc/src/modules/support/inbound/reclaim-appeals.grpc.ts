// core-svc ReclaimAppealService gRPC(ops-svc → core-svc, ADR-0623). 회수 예고·결과를 받고 소명 글을 준다.
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { coreV1Core } from '@peaket/contracts/proto';
import type { GrpcServiceBinding } from '@peaket/platform';
import type { SupportReclaims } from '../application/reclaim-appeals.js';
import type { ReclaimOutcome } from '../domain/reclaim-appeal.js';
import { failure, msOf, opsOnlyHandler, stampOf, UUID, type OpsOnlyOptions, type Req } from './ops-only.grpc.js';

const OPTIONS: protoLoader.Options = { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true };

/** 모르는 결과 이름은 undefined다(잘못 온 결과를 '아직 정해지지 않음'으로 읽지 않는다) */
const OUTCOMES: Readonly<Record<string, ReclaimOutcome | null>> = {
  RECLAIM_APPEAL_OUTCOME_UNSPECIFIED: null,
  RECLAIM_APPEAL_OUTCOME_NOT_RECLAIMED: 'NOT_RECLAIMED',
  RECLAIM_APPEAL_OUTCOME_RECLAIMED: 'RECLAIMED',
};
export interface ReclaimAppealGrpcOptions extends OpsOnlyOptions {
  readonly reclaims: Pick<SupportReclaims, 'apply' | 'appeal'>;
}

export function reclaimAppealService(o: ReclaimAppealGrpcOptions): GrpcServiceBinding {
  const def = protoLoader.fromJSON(coreV1Core as Parameters<typeof protoLoader.fromJSON>[0], OPTIONS);
  const pkg = (grpc.loadPackageDefinition(def) as unknown as { peaket: { core: { v1: { ReclaimAppealService: grpc.ServiceClientConstructor } } } }).peaket.core.v1;

  const handler = (method: string, run: (req: Req) => Promise<Req>) =>
    opsOnlyHandler(o, method, async (req) => {
      if (!UUID.test(String(req.approval_id ?? ''))) throw failure(grpc.status.INVALID_ARGUMENT, 'approval_id는 UUID여야 합니다');
      return run(req);
    });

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
      return { body: a.body, submitted_at: stampOf(a.submittedAtMs) };
    }),
  };
  return { definition: pkg.ReclaimAppealService.service, handlers };
}
