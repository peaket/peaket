// core-svc MerchReturnService gRPC(ops-svc → core-svc, ADR-0628). CS가 판단할 반품을 주고 판단을 받는다.
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { coreV1Core } from '@peaket/contracts/proto';
import type { GrpcServiceBinding } from '@peaket/platform';
import { failure, opsOnlyHandler, type OpsOnlyOptions, stampOf, UUID } from '../../support/index.js';
import type { MerchReturns } from '../application/merch-returns.js';

const OPTIONS: protoLoader.Options = { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true };

export interface MerchReturnGrpcOptions extends OpsOnlyOptions {
  readonly returns: Pick<MerchReturns, 'find' | 'decide'>;
}

const itemIdOf = (v: unknown): string => {
  const id = String(v ?? '').toLowerCase();
  if (!UUID.test(id)) throw failure(grpc.status.INVALID_ARGUMENT, 'item_id가 올바르지 않습니다');
  return id;
};
const notFound = () => failure(grpc.status.NOT_FOUND, '반품을 요청한 항목이 아닙니다');

export function merchReturnService(o: MerchReturnGrpcOptions): GrpcServiceBinding {
  const def = protoLoader.fromJSON(coreV1Core as Parameters<typeof protoLoader.fromJSON>[0], OPTIONS);
  // type-escape: proto-loader가 만든 패키지에는 서비스 타입이 없다
  const pkg = (grpc.loadPackageDefinition(def) as unknown as { peaket: { core: { v1: { MerchReturnService: grpc.ServiceClientConstructor } } } }).peaket.core.v1;
  const handlers: grpc.UntypedServiceImplementation = {
    GetMerchReturn: opsOnlyHandler(o, 'GetMerchReturn', async (r) => {
      const f = await o.returns.find(itemIdOf(r.item_id));
      if (!f) throw notFound();
      return {
        order_number: f.orderNumber,
        product_name: f.productName,
        quantity: f.quantity,
        goods_amount: f.goodsAmount,
        return_fee: f.returnFee,
        item_status: f.status,
        reason: f.reason,
        ticket_linked: f.ticketLinked,
        requested_at: stampOf(f.requestedAtMs),
        ...(f.receivedAtMs === null ? {} : { received_at: stampOf(f.receivedAtMs) }),
        ...(f.refund ? { refunded_at: stampOf(f.refund.refundedAtMs), refund_amount: f.refund.amount, waited_for_account: f.refund.waitedForAccount } : {}),
        reject_reason_code: f.rejection?.reasonCode ?? '',
        reject_evidence: f.rejection?.evidence ?? '',
        decisions: [...f.decisions],
      };
    }),
    DecideMerchReturn: opsOnlyHandler(o, 'DecideMerchReturn', async (r) => {
      const itemId = itemIdOf(r.item_id);
      if (r.decision !== 'ACCEPT' && r.decision !== 'DENY') throw failure(grpc.status.INVALID_ARGUMENT, 'decision은 ACCEPT나 DENY입니다');
      const out = await o.returns.decide(itemId, r.decision);
      if (out === 'NOT_FOUND') throw notFound();
      if (out === 'CONFLICT') throw failure(grpc.status.FAILED_PRECONDITION, '지금 할 수 없는 판단입니다');
      return {};
    }),
  };
  return { definition: pkg.MerchReturnService.service, handlers };
}
