// 매표소 모듈의 gRPC 클라이언트가 함께 쓰는 조각: 설명자 읽기, 주소 나누기, 한 번 부르기.
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { createGrpcClient, type GrpcLbProfile } from '@peaket/platform';

const PROTO_LOAD_OPTIONS: protoLoader.Options = { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true };

type Unary = (req: object, md: grpc.Metadata, opts: grpc.CallOptions, cb: (e: grpc.ServiceError | null, v?: Record<string, unknown>) => void) => grpc.ClientUnaryCall;

export interface ServiceClientOptions {
  /** host:port */
  readonly address: string;
  /** 설명자(@peaket/contracts/proto) */
  readonly descriptor: unknown;
  /** 예 'peaket.payment.v1.PaymentService' */
  readonly service: string;
  readonly dependency: string;
  readonly timeoutCapMs: number;
  readonly profile?: GrpcLbProfile;
}

/** 서비스 하나의 단항 호출 클라이언트 */
export class ServiceClient {
  readonly #client: grpc.Client;

  /** @throws Error 주소가 host:port 모양이 아님(시작 실패) */
  constructor(private readonly o: ServiceClientOptions) {
    const at = o.address.lastIndexOf(':');
    const port = Number(o.address.slice(at + 1));
    if (at <= 0 || !Number.isInteger(port) || port <= 0 || port > 65_535) throw new Error(`${o.dependency} 주소는 host:port여야 한다`);
    const root = grpc.loadPackageDefinition(protoLoader.fromJSON(o.descriptor as Parameters<typeof protoLoader.fromJSON>[0], PROTO_LOAD_OPTIONS));
    const ctor = o.service.split('.').reduce<unknown>((node, name) => (node as Record<string, unknown>)[name], root) as grpc.ServiceClientConstructor;
    this.#client = createGrpcClient(ctor, { host: o.address.slice(0, at), port, profile: o.profile ?? 'service', dependency: o.dependency, caller: 'purchase-svc', timeoutCapMs: o.timeoutCapMs }) as unknown as grpc.Client;
  }

  /** @throws grpc.ServiceError 등 부르다 난 오류 그대로 */
  call(method: string, request: object, deadlineMs: number = this.o.timeoutCapMs): Promise<Record<string, unknown>> {
    const unary = (this.#client as unknown as Record<string, Unary>)[method];
    if (!unary) throw new Error(`${this.o.service}에 ${method}가 없다(코드 오류)`);
    return new Promise((resolve, reject) => {
      unary.call(this.#client, request, new grpc.Metadata(), { deadline: new Date(Date.now() + Math.min(deadlineMs, this.o.timeoutCapMs)) }, (e, v) => (e ? reject(e) : resolve(v ?? {})));
    });
  }

  close(): void {
    this.#client.close();
  }
}

/** proto Timestamp{seconds, nanos} → epoch ms. 비었거나 틀린 값이면 undefined */
export function epochMsOf(v: unknown): number | undefined {
  const { seconds, nanos } = (typeof v === 'object' && v !== null ? v : {}) as { seconds?: unknown; nanos?: unknown };
  const at = Number(seconds) * 1_000 + Math.floor(Number(nanos ?? 0) / 1_000_000);
  return Number.isSafeInteger(at) && at > 0 ? at : undefined;
}

export const isNotFound = (e: unknown): boolean => typeof e === 'object' && e !== null && (e as { code?: unknown }).code === grpc.status.NOT_FOUND;
