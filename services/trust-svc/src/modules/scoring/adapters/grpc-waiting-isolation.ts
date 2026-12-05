// queue-svc QueueService.IsolateWaiting 호출(F-04-21-consume, docs/api/proto/peaket/queue/v1/queue.proto 13~55행).
// 데드라인 1초 [가정]. 모르는 결과는 조용히 NOT_WAITING으로 바꾸지 않고 던져 묶음을 다시 쓴다(계획 §3.5, 열린 질문 8).
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { queueV1Queue } from '@peaket/contracts/proto';
import { createGrpcClient, type GrpcLbProfile } from '@peaket/platform';
import type { IsolateResult, ReassessPattern, WaitingIsolation } from '../domain/reassess-ports.js';

export const ISOLATE_WAITING_DEADLINE_MS = 1_000;

const PROTO_LOAD_OPTIONS: protoLoader.Options = { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true };
type Unary = (req: object, md: grpc.Metadata, opts: grpc.CallOptions, cb: (e: grpc.ServiceError | null, v?: Record<string, unknown>) => void) => grpc.ClientUnaryCall;

const RESULT: Readonly<Record<string, IsolateResult>> = {
  ISOLATE_RESULT_ISOLATED: 'ISOLATED',
  ISOLATE_RESULT_NOT_WAITING: 'NOT_WAITING',
  ISOLATE_RESULT_ALREADY_ISOLATED: 'ALREADY_ISOLATED',
  ISOLATE_RESULT_CAP_REACHED: 'CAP_REACHED',
};

const PATTERN: Readonly<Record<ReassessPattern, string>> = {
  DEVICE_SHARE: 'REASSESS_PATTERN_DEVICE_SHARE',
  BEHAVIOR_REPLAY: 'REASSESS_PATTERN_BEHAVIOR_REPLAY',
};

export class GrpcWaitingIsolation implements WaitingIsolation {
  readonly #client: grpc.Client & { IsolateWaiting: Unary };

  constructor(address: string, profile: GrpcLbProfile = 'service') {
    const at = address.lastIndexOf(':');
    const port = Number(address.slice(at + 1));
    if (at <= 0 || !Number.isInteger(port) || port <= 0) throw new Error(`queue-svc 주소는 host:port여야 한다: ${address}`);
    const def = protoLoader.fromJSON(queueV1Queue as Parameters<typeof protoLoader.fromJSON>[0], PROTO_LOAD_OPTIONS);
    const root = grpc.loadPackageDefinition(def) as unknown as { peaket: { queue: { v1: { QueueService: grpc.ServiceClientConstructor } } } };
    this.#client = createGrpcClient(root.peaket.queue.v1.QueueService, {
      host: address.slice(0, at),
      port,
      profile,
      dependency: 'queue-svc',
      timeoutCapMs: ISOLATE_WAITING_DEADLINE_MS,
    }) as unknown as grpc.Client & { IsolateWaiting: Unary };
  }

  async isolate(i: { eventId: string; pid: string; eventKey: string; pattern: ReassessPattern }): Promise<IsolateResult> {
    const res = await new Promise<Record<string, unknown>>((resolve, reject) => {
      this.#client.IsolateWaiting(
        { event_id: i.eventId, pid: i.pid, event_key: i.eventKey, pattern: PATTERN[i.pattern] },
        new grpc.Metadata(),
        { deadline: Date.now() + ISOLATE_WAITING_DEADLINE_MS },
        (e, v) => (e ? reject(e) : resolve(v ?? {})),
      );
    });
    const result = RESULT[String(res.result ?? '')];
    if (result === undefined) throw new Error(`모르는 IsolateWaiting 결과 ${String(res.result ?? '')}`);
    return result;
  }

  close(): void {
    this.#client.close();
  }
}
