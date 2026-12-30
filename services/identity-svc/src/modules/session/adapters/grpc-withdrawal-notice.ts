// core-svc WithdrawalNoticeService.SendWithdrawalNotice 클라이언트(ADR-0681). 탈퇴를 커밋한 뒤 한 번 부른다.
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { coreV1Core } from '@peaket/contracts/proto';
import { createGrpcClient, type GrpcLbProfile } from '@peaket/platform';
import type { WithdrawalNotice } from '../domain/withdrawal.js';

const PROTO_LOAD_OPTIONS: protoLoader.Options = { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true };
const DEADLINE_MS = 1_000;

type Client = grpc.Client & { SendWithdrawalNotice(req: object, md: grpc.Metadata, o: grpc.CallOptions, cb: (e: grpc.ServiceError | null) => void): grpc.ClientUnaryCall };

export class GrpcWithdrawalNotice implements WithdrawalNotice {
  readonly #client: Client;

  constructor(address: string, profile: GrpcLbProfile = 'service') {
    const at = address.lastIndexOf(':');
    const port = Number(address.slice(at + 1));
    if (at <= 0 || !Number.isInteger(port) || port <= 0) throw new Error(`WithdrawalNoticeService 주소는 host:port여야 한다: ${address}`);
    const definition = protoLoader.fromJSON(coreV1Core as Parameters<typeof protoLoader.fromJSON>[0], PROTO_LOAD_OPTIONS);
    const root = grpc.loadPackageDefinition(definition) as unknown as { peaket: { core: { v1: { WithdrawalNoticeService: grpc.ServiceClientConstructor } } } };
    this.#client = createGrpcClient(root.peaket.core.v1.WithdrawalNoticeService, {
      host: address.slice(0, at),
      port,
      profile,
      dependency: 'core-svc',
      timeoutCapMs: DEADLINE_MS,
    }) as unknown as Client;
  }

  withdrawn(i: { accountId: string; email: string }): Promise<void> {
    return new Promise((resolve, reject) => {
      this.#client.SendWithdrawalNotice({ account_id: i.accountId, email: i.email }, new grpc.Metadata(), { deadline: Date.now() + DEADLINE_MS }, (e) => (e ? reject(e) : resolve()));
    });
  }
}
