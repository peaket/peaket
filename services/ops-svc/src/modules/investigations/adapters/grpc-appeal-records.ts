// core-svc AppealRecordService gRPC 클라이언트(ADR-0625). 소명 글을 읽고 결정을 보낸다.
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { coreV1Core } from '@peaket/contracts/proto';
import { createGrpcClient } from '@peaket/platform';
import type { AppealVerdict } from '../../cases/index.js';
import type { AppealRecordsPort } from '../domain/ports.js';

const OPTIONS: protoLoader.Options = { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true };
const DEADLINE_MS = 3_000;
/** 한 번에 물을 수 있는 소명 수(core.proto GetAppealTexts) */
const IDS_MAX = 200;
type Method = 'GetAppealTexts' | 'RecordAppealResult';
type Unary = (req: object, md: grpc.Metadata, opts: grpc.CallOptions, cb: (e: grpc.ServiceError | null, v?: Record<string, unknown>) => void) => grpc.ClientUnaryCall;
type Stamp = { seconds?: number; nanos?: number };

export class GrpcAppealRecords implements AppealRecordsPort {
  readonly #client: grpc.Client & Record<Method, Unary>;

  constructor(o: { address: string; internalToken?: string }) {
    const at = o.address.lastIndexOf(':');
    const port = Number(o.address.slice(at + 1));
    if (at <= 0 || !Number.isInteger(port)) throw new Error(`PEAKET_CORE_GRPC_URL은 host:port여야 한다: ${o.address}`);
    const def = protoLoader.fromJSON(coreV1Core as Parameters<typeof protoLoader.fromJSON>[0], OPTIONS);
    const pkg = (grpc.loadPackageDefinition(def) as unknown as { peaket: { core: { v1: { AppealRecordService: grpc.ServiceClientConstructor } } } }).peaket.core.v1;
    this.#client = createGrpcClient(pkg.AppealRecordService, {
      host: o.address.slice(0, at),
      port,
      profile: 'service',
      dependency: 'core-svc',
      caller: 'ops-svc',
      timeoutCapMs: DEADLINE_MS,
      ...(o.internalToken ? { internalToken: o.internalToken } : {}),
    }) as unknown as grpc.Client & Record<Method, Unary>;
  }

  async texts(appealIds: readonly string[]): Promise<ReadonlyMap<string, { body: string; submittedAtMs: number }>> {
    const out = new Map<string, { body: string; submittedAtMs: number }>();
    for (let i = 0; i < appealIds.length; i += IDS_MAX) {
      const v = await this.#call('GetAppealTexts', { appeal_ids: appealIds.slice(i, i + IDS_MAX) });
      for (const a of (v.appeals ?? []) as { appeal_id: string; body: string; submitted_at?: Stamp | null }[]) {
        out.set(a.appeal_id, { body: a.body, submittedAtMs: (a.submitted_at?.seconds ?? 0) * 1_000 + Math.floor((a.submitted_at?.nanos ?? 0) / 1_000_000) });
      }
    }
    return out;
  }

  async record(appealId: string, o: AppealVerdict): Promise<boolean> {
    try {
      await this.#call('RecordAppealResult', {
        appeal_id: appealId,
        result: o.result ?? '',
        note: o.note ?? '',
        decided_at: { seconds: Math.floor(o.decidedAtMs / 1_000), nanos: (o.decidedAtMs % 1_000) * 1_000_000 },
      });
      return true;
    } catch (e) {
      if ((e as grpc.ServiceError).code === grpc.status.NOT_FOUND) return false;
      throw e;
    }
  }

  close(): void {
    this.#client.close();
  }

  #call(method: Method, req: object): Promise<Record<string, unknown>> {
    return new Promise((resolve, reject) => this.#client[method](req, new grpc.Metadata(), { deadline: Date.now() + DEADLINE_MS }, (e, v) => (e ? reject(e) : resolve(v ?? {}))));
  }
}
