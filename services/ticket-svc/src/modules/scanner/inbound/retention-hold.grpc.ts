// ops-svc → ticket-svc RetentionHoldService(docs/api/proto/peaket/ticket/v1/retention_hold.proto, ADR-0586)의 정의. 처리기는 플랫폼의 retentionHoldHandlers다.
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { ticketV1Retentionhold } from '@peaket/contracts/proto';

type Package = { RetentionHoldService: grpc.ServiceClientConstructor };
let loaded: Package | undefined;

export function retentionHoldServiceDefinition(): grpc.ServiceDefinition {
  loaded ??= (
    grpc.loadPackageDefinition(protoLoader.fromJSON(ticketV1Retentionhold as Parameters<typeof protoLoader.fromJSON>[0], { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true })) as unknown as {
      peaket: { ticket: { v1: Package } };
    }
  ).peaket.ticket.v1;
  return loaded.RetentionHoldService.service;
}
