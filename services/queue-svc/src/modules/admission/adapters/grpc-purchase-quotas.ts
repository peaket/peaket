// purchase-svc PurchaseQuotaService.CheckPurchaseQuota 호출(docs/api/proto/peaket/purchase/v1/quota.proto, F-02-1).
// 데드라인 500ms [가정]. 오류·데드라인 넘김·모르는 응답은 PurchaseQuotaUnavailable로 던지고 confirm-admission이 fail-open한다.
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { purchaseV1Quota } from '@peaket/contracts/proto';
import { createGrpcClient, type GrpcLbProfile, INTERNAL_GRPC_CALLER_HEADER, INTERNAL_GRPC_TOKEN_HEADER } from '@peaket/platform';
import { type PurchaseQuotas, PurchaseQuotaUnavailable } from '../domain/ports.js';

export const PURCHASE_QUOTA_DEADLINE_MS = 500;

const OPTIONS: protoLoader.Options = { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true };
type Unary = (req: object, md: grpc.Metadata, opts: grpc.CallOptions, cb: (e: grpc.ServiceError | null, v?: Record<string, unknown>) => void) => grpc.ClientUnaryCall;

export class GrpcPurchaseQuotas implements PurchaseQuotas {
  readonly #client: grpc.Client & { CheckPurchaseQuota: Unary };
  readonly #metadata: grpc.Metadata;

  constructor(address: string, profile: GrpcLbProfile = 'service', o: { internalToken?: string } = {}) {
    const def = protoLoader.fromJSON(purchaseV1Quota as Parameters<typeof protoLoader.fromJSON>[0], OPTIONS);
    const root = grpc.loadPackageDefinition(def) as unknown as { peaket: { purchase: { v1: { PurchaseQuotaService: grpc.ServiceClientConstructor } } } };
    const at = address.lastIndexOf(':');
    const port = Number(address.slice(at + 1));
    if (at <= 0 || !Number.isInteger(port) || port <= 0) throw new Error(`purchase-svc 주소는 host:port여야 한다: ${address}`);
    this.#client = createGrpcClient(root.peaket.purchase.v1.PurchaseQuotaService, {
      host: address.slice(0, at),
      port,
      profile,
      dependency: 'purchase-svc',
      timeoutCapMs: PURCHASE_QUOTA_DEADLINE_MS,
    }) as unknown as grpc.Client & { CheckPurchaseQuota: Unary };
    this.#metadata = new grpc.Metadata();
    if (o.internalToken) {
      this.#metadata.set(INTERNAL_GRPC_TOKEN_HEADER, o.internalToken);
      this.#metadata.set(INTERNAL_GRPC_CALLER_HEADER, 'queue-svc');
    }
  }

  async check(i: { accountId: string; eventId: string; pids: readonly string[] }): Promise<{ exhausted: boolean; limit: number; used: number }> {
    let raw: Record<string, unknown>;
    try {
      raw = await new Promise<Record<string, unknown>>((resolve, reject) => {
        this.#client.CheckPurchaseQuota(
          { account_id: i.accountId, event_id: i.eventId, pids: [...i.pids] },
          this.#metadata,
          { deadline: Date.now() + PURCHASE_QUOTA_DEADLINE_MS },
          (e, v) => (e ? reject(e) : resolve(v ?? {})),
        );
      });
    } catch (e) {
      throw new PurchaseQuotaUnavailable('purchase-svc가 한도 확인에 답하지 않았다', { cause: e });
    }
    const limit = Number(raw.limit);
    const used = Number(raw.used);
    if (typeof raw.exhausted !== 'boolean' || !Number.isSafeInteger(limit) || limit < 0 || !Number.isSafeInteger(used) || used < 0) {
      throw new PurchaseQuotaUnavailable('한도 확인 응답 모양이 틀렸다');
    }
    return { exhausted: raw.exhausted, limit, used };
  }

  close(): void {
    this.#client.close();
  }
}
