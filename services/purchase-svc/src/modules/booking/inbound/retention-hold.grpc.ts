// ops-svc → purchase-svc RetentionHoldService(docs/api/proto/peaket/purchase/v1/retention_hold.proto, ADR-0586)의 정의. 처리기는 플랫폼의 retentionHoldHandlers다.
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { purchaseV1Retentionhold } from '@peaket/contracts/proto';

type Package = { RetentionHoldService: grpc.ServiceClientConstructor };
let loaded: Package | undefined;

export function retentionHoldServiceDefinition(): grpc.ServiceDefinition {
  loaded ??= (
    grpc.loadPackageDefinition(protoLoader.fromJSON(purchaseV1Retentionhold as Parameters<typeof protoLoader.fromJSON>[0], { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true })) as unknown as {
      peaket: { purchase: { v1: Package } };
    }
  ).peaket.purchase.v1;
  return loaded.RetentionHoldService.service;
}
