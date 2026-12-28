// core-svc MerchReturnService gRPC 클라이언트(ADR-0628). CS가 판단할 반품을 읽고 판단을 보낸다.
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { coreV1Core } from '@peaket/contracts/proto';
import { createGrpcClient } from '@peaket/platform';
import type { MerchReturnDecisionValue, MerchReturnFact, MerchReturnsPort } from '../domain/merch-return.js';

const OPTIONS: protoLoader.Options = { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true };
const DEADLINE_MS = 3_000;
type Method = 'GetMerchReturn' | 'DecideMerchReturn';
type Unary = (req: object, md: grpc.Metadata, opts: grpc.CallOptions, cb: (e: grpc.ServiceError | null, v?: Record<string, unknown>) => void) => grpc.ClientUnaryCall;

const codeOf = (e: unknown): number | undefined => (e as Partial<grpc.ServiceError>).code;

/** 비운 시각은 null */
function msOf(v: unknown): number | null {
  const at = v as { seconds?: number; nanos?: number } | null | undefined;
  return at ? (at.seconds ?? 0) * 1_000 + Math.floor((at.nanos ?? 0) / 1_000_000) : null;
}

export class GrpcMerchReturns implements MerchReturnsPort {
  readonly #client: grpc.Client & Record<Method, Unary>;

  constructor(o: { address: string; internalToken?: string }) {
    const at = o.address.lastIndexOf(':');
    const port = Number(o.address.slice(at + 1));
    if (at <= 0 || !Number.isInteger(port)) throw new Error(`PEAKET_CORE_GRPC_URL은 host:port여야 한다: ${o.address}`);
    const def = protoLoader.fromJSON(coreV1Core as Parameters<typeof protoLoader.fromJSON>[0], OPTIONS);
    // type-escape: proto-loader가 만든 패키지에는 서비스 타입이 없다
    const pkg = (grpc.loadPackageDefinition(def) as unknown as { peaket: { core: { v1: { MerchReturnService: grpc.ServiceClientConstructor } } } }).peaket.core.v1;
    this.#client = createGrpcClient(pkg.MerchReturnService, {
      host: o.address.slice(0, at),
      port,
      profile: 'service',
      dependency: 'core-svc',
      caller: 'ops-svc',
      timeoutCapMs: DEADLINE_MS,
      ...(o.internalToken ? { internalToken: o.internalToken } : {}),
    }) as unknown as grpc.Client & Record<Method, Unary>;
  }

  async find(itemId: string): Promise<MerchReturnFact | undefined> {
    try {
      const v = await this.#call('GetMerchReturn', { item_id: itemId });
      const refundedAtMs = msOf(v.refunded_at);
      return {
        orderNumber: String(v.order_number),
        productName: String(v.product_name),
        quantity: Number(v.quantity),
        goodsAmount: Number(v.goods_amount),
        returnFee: Number(v.return_fee),
        itemStatus: String(v.item_status),
        reason: String(v.reason),
        ticketLinked: v.ticket_linked === true,
        requestedAtMs: msOf(v.requested_at) ?? 0,
        receivedAtMs: msOf(v.received_at),
        refund: refundedAtMs === null ? null : { amount: Number(v.refund_amount), refundedAtMs, waitedForAccount: v.waited_for_account === true },
        rejection: v.reject_reason_code ? { reasonCode: String(v.reject_reason_code), evidence: String(v.reject_evidence) } : null,
        decisions: (v.decisions as string[]).filter((d): d is MerchReturnDecisionValue => d === 'ACCEPT' || d === 'DENY'),
      };
    } catch (e) {
      if (codeOf(e) === grpc.status.NOT_FOUND) return undefined;
      throw e;
    }
  }

  async decide(itemId: string, decision: MerchReturnDecisionValue): Promise<'OK' | 'NOT_FOUND' | 'CONFLICT'> {
    try {
      await this.#call('DecideMerchReturn', { item_id: itemId, decision });
      return 'OK';
    } catch (e) {
      if (codeOf(e) === grpc.status.NOT_FOUND) return 'NOT_FOUND';
      if (codeOf(e) === grpc.status.FAILED_PRECONDITION) return 'CONFLICT';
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
