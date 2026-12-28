// 받는 층: gRPC PurchaseQuotaService(docs/api/proto/peaket/purchase/v1/quota.proto). queue-svc만 부른다.
// 요청 모양이 틀리면 INVALID_ARGUMENT, 회차 판이 없거나 읽지 못하면 UNAVAILABLE(부르는 쪽은 fail-open),
// 그 밖은 INTERNAL이다. 로그에는 받은 값·계정 ID를 싣지 않는다.
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { purchaseV1Quota } from '@peaket/contracts/proto';
import { verifyInternalGrpcActor } from '@peaket/platform';
import type { CheckPurchaseQuota } from '../application/check-purchase-quota.js';

export interface PurchaseQuotaPackage {
  PurchaseQuotaService: grpc.ServiceClientConstructor;
}

const OPTIONS: protoLoader.Options = { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true };
let pkg: PurchaseQuotaPackage | undefined;

export function purchaseQuotaPackage(): PurchaseQuotaPackage {
  if (!pkg) {
    const def = protoLoader.fromJSON(purchaseV1Quota as Parameters<typeof protoLoader.fromJSON>[0], OPTIONS);
    pkg = (grpc.loadPackageDefinition(def) as unknown as { peaket: { purchase: { v1: PurchaseQuotaPackage } } }).peaket.purchase.v1;
  }
  return pkg;
}

type Req = Record<string, unknown>;
const text = (v: unknown): string => (typeof v === 'string' ? v : '');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function purchaseQuotaHandlers(
  check: { run(i: { accountId: string; eventId: string; pids: readonly string[] }): Promise<{ kind: 'OK'; exhausted: boolean; limit: number; used: number } | { kind: 'NOT_READY' }> },
  onError: (method: string, err: unknown) => void,
  o?: { readonly internalToken?: string },
): grpc.UntypedServiceImplementation {
  const CheckPurchaseQuota: grpc.handleUnaryCall<Req, object> = (call, cb) => {
    if (o?.internalToken && !verifyInternalGrpcActor(call.metadata, o.internalToken, { caller: 'queue-svc' }).ok) {
      cb({ code: grpc.status.PERMISSION_DENIED, details: '부를 수 없는 호출자다' });
      return;
    }
    const accountId = text(call.request.account_id);
    const eventId = text(call.request.event_id);
    if (!UUID.test(accountId) || !UUID.test(eventId)) {
      cb({ code: grpc.status.INVALID_ARGUMENT, details: '요청 모양이 틀렸다' });
      return;
    }
    const pids = Array.isArray(call.request.pids) ? call.request.pids.filter((v): v is string => typeof v === 'string' && v !== '') : [];
    void check.run({ accountId, eventId, pids }).then(
      (r) => {
        if (r.kind === 'NOT_READY') {
          cb({ code: grpc.status.UNAVAILABLE, details: '지금 처리할 수 없다' });
          return;
        }
        cb(null, { exhausted: r.exhausted, limit: r.limit, used: r.used });
      },
      (err: unknown) => {
        onError('CheckPurchaseQuota', err);
        cb({ code: grpc.status.UNAVAILABLE, details: '지금 처리할 수 없다' });
      },
    );
  };
  return { CheckPurchaseQuota };
}
