// identity-svc ScannerSessionQueryService 클라이언트. 기기에 스태프가 로그인해 있는지만 옮기고 별명은 버린다(파트너 현장 현황, ADR-0688).
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { identityV1Identity } from '@peaket/contracts/proto';
import { createGrpcClient, type GrpcLbProfile } from '@peaket/platform';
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

  constructor(address: string, profile: GrpcLbProfile = 'service') {
    const at = address.lastIndexOf(':');
    const def = protoLoader.fromJSON(identityV1Identity as Parameters<typeof protoLoader.fromJSON>[0], OPTIONS);
    // type-escape: grpc.loadPackageDefinition의 반환은 중첩 이름공간이라 타입이 없다(contracts 생성물 형식) SCR-037
    const Service = (grpc.loadPackageDefinition(def) as unknown as { peaket: { identity: { v1: { ScannerSessionQueryService: grpc.ServiceClientConstructor } } } }).peaket.identity.v1.ScannerSessionQueryService;
    this.#client = createGrpcClient(Service, { host: address.slice(0, at), port: Number(address.slice(at + 1)), profile, dependency: 'identity-svc', timeoutCapMs: DEADLINE_MS }) as unknown as QueryClient;
  }

  async signedIn(deviceIds: readonly string[]): Promise<ReadonlySet<string>> {
    const pages: string[][] = [];
    for (let i = 0; i < deviceIds.length; i += DEVICES_PER_CALL) pages.push(deviceIds.slice(i, i + DEVICES_PER_CALL));
    const answers = await Promise.all(pages.map((page) => this.#ask(page)));
    return new Set(answers.flatMap(({ sessions }) => sessions.filter((s) => s.signed_in).map((s) => s.device_id)));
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
