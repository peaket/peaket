// 받는 쪽: gRPC WalkupStaffService.CountStaffWalkupSales(docs/api/proto/peaket/purchase/v1/walkup_staff.proto, ADR-0692).
// identity-svc가 파트너의 스태프 명단에 매표 담당의 판매 기록을 붙일 때 부른다. 회차가 그 파트너의 것인지는 identity-svc가 먼저 본다.
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { purchaseV1Walkupstaff } from '@peaket/contracts/proto';
import { type SellerTally, sellerNeedsReview } from '../domain/seller-tally.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const OPTIONS: protoLoader.Options = { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true };

let service: grpc.ServiceDefinition | undefined;
export function walkupStaffServiceDefinition(): grpc.ServiceDefinition {
  if (!service) {
    const def = protoLoader.fromJSON(purchaseV1Walkupstaff as Parameters<typeof protoLoader.fromJSON>[0], OPTIONS);
    service = (grpc.loadPackageDefinition(def) as unknown as { peaket: { purchase: { v1: { WalkupStaffService: grpc.ServiceClientConstructor } } } }).peaket.purchase.v1.WalkupStaffService.service;
  }
  return service;
}

export function walkupStaffHandlers(store: { sellerTallies(eventId: string): Promise<SellerTally[]> }, onError: (err: unknown) => void): grpc.UntypedServiceImplementation {
  return {
    CountStaffWalkupSales: (call: grpc.ServerUnaryCall<{ event_id?: unknown }, object>, cb: grpc.sendUnaryData<object>) => {
      const eventId = call.request.event_id;
      if (typeof eventId !== 'string' || !UUID.test(eventId)) return cb({ code: grpc.status.INVALID_ARGUMENT, details: 'event_id가 올바르지 않다' });
      store.sellerTallies(eventId).then(
        (tallies) => cb(null, { staff: tallies.map((t) => ({ account_id: t.sellerAccountId, sales: t.saleCount, canceled: t.canceledCount, reissued: t.reissueCount, needs_review: sellerNeedsReview(t) })) }),
        (err: unknown) => {
          onError(err);
          cb({ code: grpc.status.UNAVAILABLE, details: '판매 기록을 읽지 못했다' });
        },
      );
    },
  };
}
