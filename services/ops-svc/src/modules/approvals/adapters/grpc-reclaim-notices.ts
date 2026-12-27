// core-svc ReclaimAppealService gRPC 클라이언트(ADR-0623). 회수 예고·결과를 보내고 받은 사람의 소명 글을 읽는다.
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { coreV1Core } from '@peaket/contracts/proto';
import { createGrpcClient } from '@peaket/platform';
import type { ReclaimNoticeSender } from '../domain/lifecycle-ports.js';

const OPTIONS: protoLoader.Options = { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true };
const DEADLINE_MS = 3_000;
type Unary = (req: object, md: grpc.Metadata, opts: grpc.CallOptions, cb: (e: grpc.ServiceError | null, v?: Record<string, unknown>) => void) => grpc.ClientUnaryCall;
type Client = grpc.Client & { SetReclaimAppealView: Unary; GetReclaimAppeal: Unary };

export class GrpcReclaimNotices implements ReclaimNoticeSender {
  readonly #client: Client;

  constructor(o: { address: string; internalToken?: string }) {
    const at = o.address.lastIndexOf(':');
    const port = Number(o.address.slice(at + 1));
    if (at <= 0 || !Number.isInteger(port)) throw new Error(`PEAKET_CORE_GRPC_URL은 host:port여야 한다: ${o.address}`);
    const def = protoLoader.fromJSON(coreV1Core as Parameters<typeof protoLoader.fromJSON>[0], OPTIONS);
    const pkg = (grpc.loadPackageDefinition(def) as unknown as { peaket: { core: { v1: { ReclaimAppealService: grpc.ServiceClientConstructor } } } }).peaket.core.v1;
    this.#client = createGrpcClient(pkg.ReclaimAppealService, {
      host: o.address.slice(0, at),
      port,
      profile: 'service',
      dependency: 'core-svc',
      caller: 'ops-svc',
      timeoutCapMs: DEADLINE_MS,
      ...(o.internalToken ? { internalToken: o.internalToken } : {}),
    }) as unknown as Client;
  }

  async set(i: Parameters<ReclaimNoticeSender['set']>[0]): Promise<void> {
    await this.#call('SetReclaimAppealView', {
      approval_id: i.approvalId,
      account_id: i.accountId,
      event_id: i.eventId,
      ticket_id: i.ticketId,
      seat_label: i.seatLabel ?? '',
      due_at: { seconds: Math.floor(i.dueAtMs / 1_000), nanos: (i.dueAtMs % 1_000) * 1_000_000 },
      outcome: `RECLAIM_APPEAL_OUTCOME_${i.outcome ?? 'UNSPECIFIED'}`,
    });
  }

  async appeal(approvalId: string): Promise<{ body: string } | null> {
    try {
      const v = await this.#call('GetReclaimAppeal', { approval_id: approvalId });
      return { body: String(v.body ?? '') };
    } catch (e) {
      if ((e as grpc.ServiceError).code === grpc.status.NOT_FOUND) return null;
      throw e;
    }
  }

  close(): void {
    this.#client.close();
  }

  #call(method: 'SetReclaimAppealView' | 'GetReclaimAppeal', req: object): Promise<Record<string, unknown>> {
    return new Promise((resolve, reject) => this.#client[method](req, new grpc.Metadata(), { deadline: Date.now() + DEADLINE_MS }, (e, v) => (e ? reject(e) : resolve(v ?? {}))));
  }
}
