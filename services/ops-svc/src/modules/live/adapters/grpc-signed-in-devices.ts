// ops-svc → identity-svc ScannerSessionQueryService 클라이언트(ADR-0148 결정 1). 기기에 스태프가 로그인해 있는지만 옮기고 별명은 버린다.
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { identityV1Identity } from '@peaket/contracts/proto';
import { createGrpcClient } from '@peaket/platform';
import type { SignedInDevices } from '../domain/ports.js';

const OPTIONS: protoLoader.Options = { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true };
const DEADLINE_MS = 1_000;
/** 한 번에 묻는 기기 수 상한(identity.proto) */
const DEVICES_PER_CALL = 100;

interface SessionsMessage {
  readonly sessions: readonly { readonly device_id: string; readonly signed_in: boolean }[];
}
interface QueryClient {
  ListActiveScannerSessions(req: { device_ids: readonly string[] }, md: grpc.Metadata, opts: grpc.CallOptions, cb: (e: grpc.ServiceError | null, v?: SessionsMessage) => void): grpc.ClientUnaryCall;
  close(): void;
}

export class GrpcSignedInDevices implements SignedInDevices {
  readonly #client: QueryClient;

  constructor(address: string) {
    const at = address.lastIndexOf(':');
    const port = Number(address.slice(at + 1));
    if (at <= 0 || !Number.isInteger(port) || port <= 0 || port > 65_535) throw new Error('PEAKET_IDENTITY_GRPC_URL은 host:port여야 한다');
    const def = protoLoader.fromJSON(identityV1Identity as Parameters<typeof protoLoader.fromJSON>[0], OPTIONS);
    // type-escape: grpc.loadPackageDefinition의 반환은 중첩 이름공간이라 타입이 없다(contracts 생성물 형식) SCR-029
    const Service = (grpc.loadPackageDefinition(def) as unknown as { peaket: { identity: { v1: { ScannerSessionQueryService: grpc.ServiceClientConstructor } } } }).peaket.identity.v1.ScannerSessionQueryService;
    this.#client = createGrpcClient(Service, { host: address.slice(0, at), port, profile: 'service', dependency: 'identity-svc', timeoutCapMs: DEADLINE_MS, caller: 'ops-svc' }) as unknown as QueryClient;
  }

  async read(deviceIds: readonly string[]): Promise<ReadonlyMap<string, boolean>> {
    const pages: string[][] = [];
    for (let i = 0; i < deviceIds.length; i += DEVICES_PER_CALL) pages.push(deviceIds.slice(i, i + DEVICES_PER_CALL));
    const answers = await Promise.all(pages.map((page) => this.#ask(page)));
    return new Map(answers.flatMap(({ sessions }) => sessions.map((s) => [s.device_id, s.signed_in] as const)));
  }

  #ask(deviceIds: readonly string[]): Promise<SessionsMessage> {
    return new Promise((resolve, reject) => {
      this.#client.ListActiveScannerSessions({ device_ids: deviceIds }, new grpc.Metadata(), { deadline: Date.now() + DEADLINE_MS }, (e, v) => (e || !v ? reject(e ?? new Error('빈 응답')) : resolve(v)));
    });
  }

  close(): void {
    this.#client.close();
  }
}
